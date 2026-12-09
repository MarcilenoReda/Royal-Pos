import path from 'node:path';
import type Database from 'better-sqlite3';
import { calcWeightedAverageCost } from '../../../shared/currency';
import type {
  PaymentMethod,
  Purchase,
  PurchaseLineInput,
  SerialUnit,
  UsedConditionRating,
  UsedInspectionChecklist,
  User,
} from '../../../shared/types';
import { decryptFileToDataUrl, encryptDataUrlToFile } from '../../security/crypto';
import type { AuthRepository } from './authRepo';
import type { InventoryRepository } from './inventoryRepo';

export class PurchasesRepository {
  constructor(
    private db: Database.Database,
    private authRepo: AuthRepository,
    private inventoryRepo: InventoryRepository,
    private vaultDir: string,
    private masterKey: Buffer
  ) {}

  createSupplierPurchase(
    actor: User,
    input: {
      partyId: number;
      supplierInvoiceNo: string;
      shiftId: number | null;
      lines: PurchaseLineInput[];
      shippingCostPiasters?: number;
      paidPiasters: number;
      paymentMethod: PaymentMethod;
      notes?: string | null;
    }
  ): Purchase {
    if (actor.role === 'cashier') throw new Error('فواتير الشراء غير متاحة للكاشير');
    if (!input.lines.length) throw new Error('يرجى إضافة صنف واحد على الأقل');

    return this.db.transaction(() => {
      const party = this.db.prepare('SELECT * FROM parties WHERE id = ?').get(input.partyId) as Record<string, unknown> | undefined;
      if (!party) throw new Error('المورد غير موجود');

      const linesSubtotal = input.lines.reduce((s, l) => s + l.qty * l.costPiasters, 0);
      const shipping = Math.max(0, input.shippingCostPiasters ?? 0);
      const totalPiasters = linesSubtotal + shipping;
      const paidPiasters = Math.max(0, Math.min(totalPiasters, input.paidPiasters));
      const creditRemaining = totalPiasters - paidPiasters;

      const seq = (this.db.prepare('SELECT COALESCE(MAX(id), 0) + 1 as nxt FROM purchases').get() as { nxt: number }).nxt;
      const invoiceNumber = `PO-${String(seq).padStart(5, '0')}`;

      const purRes = this.db
        .prepare(
          `INSERT INTO purchases (invoice_number, supplier_invoice_no, party_id, shift_id, user_id, shipping_cost_piasters, total_piasters, paid_piasters, payment_method, status, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?)`
        )
        .run(
          invoiceNumber,
          input.supplierInvoiceNo.trim(),
          input.partyId,
          input.shiftId,
          actor.id,
          shipping,
          totalPiasters,
          paidPiasters,
          input.paymentMethod,
          input.notes ?? null
        );
      const purchaseId = Number(purRes.lastInsertRowid);

      const insertPurLine = this.db.prepare(
        `INSERT INTO purchase_lines (purchase_id, product_id, qty, cost_piasters, sell_price_piasters, batch_number, expiry_date)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );

      for (const line of input.lines) {
        if (line.qty <= 0) throw new Error('الكمية يجب أن تكون أكبر من صفر');
        const prod = this.inventoryRepo.getProductById(line.productId, true);
        if (!prod) throw new Error('الصنف غير موجود');

        const existingQty = prod.stockQty ?? 0;
        const newWeightedCost = calcWeightedAverageCost(existingQty, prod.costPiasters, line.qty, line.costPiasters);

        // Storekeeper cannot alter sell price if manager-restricted; keep existing sell price unless manager
        const nextSellPrice = actor.role === 'manager' && line.sellPricePiasters > 0 ? line.sellPricePiasters : prod.sellPricePiasters;

        insertPurLine.run(
          purchaseId,
          line.productId,
          line.qty,
          line.costPiasters,
          nextSellPrice,
          line.batchNumber ?? `PO-${seq}`,
          line.expiryDate ?? null
        );

        this.db
          .prepare("UPDATE products SET cost_piasters = ?, sell_price_piasters = ?, updated_at = datetime('now', 'localtime') WHERE id = ?")
          .run(newWeightedCost, nextSellPrice, line.productId);

        const batchRes = this.db
          .prepare('INSERT INTO stock_batches (product_id, batch_number, qty, expiry_date, cost_piasters) VALUES (?, ?, ?, ?, ?)')
          .run(line.productId, line.batchNumber ?? `PO-${seq}`, line.qty, line.expiryDate ?? null, line.costPiasters);

        this.db
          .prepare(
            "INSERT INTO stock_movements (product_id, batch_id, type, qty_delta, reference_type, reference_id, user_id) VALUES (?, ?, 'purchase', ?, 'purchase', ?, ?)"
          )
          .run(line.productId, Number(batchRes.lastInsertRowid), line.qty, purchaseId, actor.id);

        if (prod.isSerialized) {
          for (let i = 1; i <= line.qty; i++) {
            const serial = `${prod.barcode.slice(-4)}-${purchaseId}-${i}`;
            this.db
              .prepare(
                `INSERT INTO serial_units (product_id, product_name, serial_number, barcode, color, is_used, status, cost_piasters, sell_price_piasters, warranty_days, created_by_user_id)
                 VALUES (?, ?, ?, ?, ?, 0, 'in_stock', ?, ?, 90, ?)`
              )
              .run(prod.id, prod.name, serial, `SU-${purchaseId}-${prod.id}-${i}`, prod.color, line.costPiasters, nextSellPrice, actor.id);
          }
        }
      }

      if (paidPiasters > 0 && input.paymentMethod !== 'credit') {
        this.db
          .prepare(
            "INSERT INTO payments (reference_type, reference_id, shift_id, method, amount_piasters, external_ref, user_id) VALUES ('purchase', ?, ?, ?, ?, ?, ?)"
          )
          .run(purchaseId, input.shiftId, input.paymentMethod, -paidPiasters, input.supplierInvoiceNo || invoiceNumber, actor.id);
      }
      if (creditRemaining > 0) {
        this.db.prepare('UPDATE parties SET balance_piasters = balance_piasters + ? WHERE id = ?').run(creditRemaining, input.partyId);
      }

      this.authRepo.logAudit(actor.id, actor.name, 'purchase.create', 'purchase', String(purchaseId), {
        invoiceNumber,
        totalPiasters,
        paidPiasters,
      });

      return this.getPurchaseById(purchaseId)!;
    })();
  }

  returnToSupplier(
    actor: User,
    input: { purchaseId: number; shiftId: number | null; items: Array<{ productId: number; qty: number }>; refundMethod: PaymentMethod; reason: string }
  ): void {
    if (actor.role === 'cashier') throw new Error('مرتجع المشتريات غير متاح للكاشير');
    if (!input.items.length) throw new Error('يرجى تحديد الأصناف المرتجعة');

    this.db.transaction(() => {
      const purchase = this.getPurchaseById(input.purchaseId);
      if (!purchase) throw new Error('فاتورة الشراء غير موجودة');

      let refundTotal = 0;
      for (const item of input.items) {
        if (item.qty <= 0) continue;
        const origLine = purchase.lines.find((l) => l.productId === item.productId);
        if (!origLine || item.qty > origLine.qty) {
          throw new Error('كمية المرتجع تتجاوز الكمية المشتراة');
        }
        refundTotal += item.qty * origLine.costPiasters;

        let toDeduct = item.qty;
        const batches = this.db
          .prepare('SELECT * FROM stock_batches WHERE product_id = ? AND qty > 0 ORDER BY id DESC')
          .all(item.productId) as Array<Record<string, unknown>>;
        const avail = batches.reduce((s, b) => s + Number(b.qty), 0);
        if (avail < toDeduct) throw new Error(`الرصيد المتاح من ${origLine.productName} غير كافٍ للإرجاع`);

        for (const b of batches) {
          if (toDeduct <= 0) break;
          const take = Math.min(toDeduct, Number(b.qty));
          this.db.prepare('UPDATE stock_batches SET qty = qty - ? WHERE id = ?').run(take, Number(b.id));
          this.db
            .prepare(
              "INSERT INTO stock_movements (product_id, batch_id, type, qty_delta, reference_type, reference_id, user_id, notes) VALUES (?, ?, 'purchase_return', ?, 'purchase', ?, ?, ?)"
            )
            .run(item.productId, Number(b.id), -take, input.purchaseId, actor.id, input.reason);
          toDeduct -= take;
        }
      }

      if (input.refundMethod === 'credit') {
        this.db.prepare('UPDATE parties SET balance_piasters = MAX(0, balance_piasters - ?) WHERE id = ?').run(refundTotal, purchase.partyId);
      } else {
        this.db
          .prepare(
            "INSERT INTO payments (reference_type, reference_id, shift_id, method, amount_piasters, external_ref, user_id) VALUES ('purchase_return', ?, ?, ?, ?, ?, ?)"
          )
          .run(input.purchaseId, input.shiftId, input.refundMethod, refundTotal, `PR-${purchase.invoiceNumber}`, actor.id);
      }

      this.authRepo.logAudit(actor.id, actor.name, 'purchase.return', 'purchase', String(input.purchaseId), {
        refundTotal,
        reason: input.reason,
      });
    })();
  }

  listPurchases(limit = 100): Purchase[] {
    const rows = this.db
      .prepare(
        `SELECT pur.*, p.name as party_name, u.name as user_name
         FROM purchases pur
         JOIN parties p ON p.id = pur.party_id
         JOIN users u ON u.id = pur.user_id
         ORDER BY pur.id DESC LIMIT ?`
      )
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.hydratePurchase(r));
  }

  getPurchaseById(id: number): Purchase | null {
    const row = this.db
      .prepare(
        `SELECT pur.*, p.name as party_name, u.name as user_name
         FROM purchases pur
         JOIN parties p ON p.id = pur.party_id
         JOIN users u ON u.id = pur.user_id
         WHERE pur.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.hydratePurchase(row) : null;
  }

  /**
   * Used Device Intake Workflow (U-01 to U-09)
   */
  receiveUsedDevice(
    actor: User,
    input: {
      sellerName: string;
      sellerPhone: string;
      sellerNationalId: string;
      sellerIdPhotoDataUrl?: string | null;
      productId?: number | null;
      productName: string;
      serialNumber: string;
      color?: string | null;
      accessories?: string | null;
      conditionRating: UsedConditionRating;
      inspection: UsedInspectionChecklist;
      devicePhotos: string[];
      costPiasters: number;
      repairCostPiasters?: number;
      sellPricePiasters: number;
      warrantyDays: number;
      paymentMethod: Exclude<PaymentMethod, 'credit'>;
      shiftId: number | null;
      approveNow: boolean;
      confirmSellBelowCost?: boolean;
    }
  ): { unit: SerialUnit; duplicateHistory: SerialUnit[] } {
    if (!input.sellerName.trim() || !input.sellerPhone.trim() || !input.serialNumber.trim()) {
      throw new Error('يرجى استيفاء بيانات العميل البائع والسيريال');
    }

    const duplicateHistory = this.inventoryRepo.checkSerialHistory(input.serialNumber);

    if (input.approveNow) {
      if (actor.role !== 'manager') {
        throw new Error('تسعير الجهاز المستعمل واعتماده للمخزون متاح للمدير فقط');
      }
      if (input.costPiasters <= 0 || input.sellPricePiasters <= 0) {
        throw new Error('يجب تحديد سعر الشراء وسعر البيع قبل الاعتماد للمخزون');
      }
      const totalCost = input.costPiasters + (input.repairCostPiasters ?? 0);
      if (input.sellPricePiasters < totalCost && !input.confirmSellBelowCost) {
        throw new Error('سعر البيع أقل من سعر التكلفة! يرجى التأكيد الصريح للمتابعة');
      }
    }

    return this.db.transaction(() => {
      // Find or create seller party
      let party = this.db.prepare('SELECT id FROM parties WHERE phone = ? LIMIT 1').get(input.sellerPhone.trim()) as { id: number } | undefined;
      let partyId: number;
      if (party) {
        partyId = party.id;
        this.db
          .prepare('UPDATE parties SET national_id = COALESCE(?, national_id), name = ? WHERE id = ?')
          .run(input.sellerNationalId.trim() || null, input.sellerName.trim(), partyId);
      } else {
        const res = this.db
          .prepare("INSERT INTO parties (type, name, phone, national_id) VALUES ('customer', ?, ?, ?)")
          .run(input.sellerName.trim(), input.sellerPhone.trim(), input.sellerNationalId.trim() || null);
        partyId = Number(res.lastInsertRowid);
      }

      let encPath: string | null = null;
      if (input.sellerIdPhotoDataUrl) {
        const filename = `id_${Date.now()}_${Math.floor(Math.random() * 10000)}.enc`;
        encPath = path.join(this.vaultDir, 'id_photos', filename);
        encryptDataUrlToFile(input.sellerIdPhotoDataUrl, encPath, this.masterKey);
      }

      const barcode = `USED-${Date.now().toString().slice(-6)}${Math.floor(10 + Math.random() * 90)}`;
      const status = input.approveNow ? 'in_stock' : 'pending_pricing';

      const suRes = this.db
        .prepare(
          `INSERT INTO serial_units (
            product_id, product_name, serial_number, barcode, color, accessories, is_used,
            condition_rating, inspection_json, repair_cost_piasters, cost_piasters, sell_price_piasters,
            warranty_days, status, seller_party_id, seller_id_photo_enc_path, device_photos_json,
            approved_by_user_id, created_by_user_id
          ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.productId ?? null,
          input.productName.trim(),
          input.serialNumber.trim(),
          barcode,
          input.color ?? null,
          input.accessories ?? null,
          input.conditionRating,
          JSON.stringify(input.inspection),
          input.repairCostPiasters ?? 0,
          input.costPiasters,
          input.sellPricePiasters,
          input.warrantyDays,
          status,
          partyId,
          encPath,
          JSON.stringify(input.devicePhotos ?? []),
          input.approveNow ? actor.id : null,
          actor.id
        );
      const suId = Number(suRes.lastInsertRowid);

      if (input.approveNow) {
        this.db
          .prepare(
            "INSERT INTO payments (reference_type, reference_id, shift_id, method, amount_piasters, external_ref, user_id) VALUES ('used_purchase', ?, ?, ?, ?, ?, ?)"
          )
          .run(suId, input.shiftId, input.paymentMethod, -input.costPiasters, input.serialNumber.trim(), actor.id);

        if (input.productId) {
          this.db
            .prepare(
              "INSERT INTO stock_movements (product_id, serial_unit_id, type, qty_delta, reference_type, reference_id, user_id, notes) VALUES (?, ?, 'used_in', 1, 'used_purchase', ?, ?, ?)"
            )
            .run(input.productId, suId, suId, actor.id, `شراء مستعمل (${input.conditionRating})`);
        }
        this.authRepo.logAudit(actor.id, actor.name, 'used.approve_purchase', 'serial_unit', String(suId), {
          serialNumber: input.serialNumber,
          costPiasters: input.costPiasters,
          sellPricePiasters: input.sellPricePiasters,
        });
      }

      const unit = this.inventoryRepo.listSerialUnits({ includeCost: true }).find((u) => u.id === suId)!;
      return { unit, duplicateHistory };
    })();
  }

  approvePendingUsedDevice(
    actor: User,
    input: {
      serialUnitId: number;
      costPiasters: number;
      repairCostPiasters?: number;
      sellPricePiasters: number;
      warrantyDays: number;
      paymentMethod: Exclude<PaymentMethod, 'credit'>;
      shiftId: number | null;
      confirmSellBelowCost?: boolean;
    }
  ): SerialUnit {
    if (actor.role !== 'manager') throw new Error('اعتماد تسعير المستعمل متاح للمدير فقط');
    if (input.costPiasters <= 0 || input.sellPricePiasters <= 0) {
      throw new Error('يجب تحديد سعر الشراء وسعر البيع');
    }
    const totalCost = input.costPiasters + (input.repairCostPiasters ?? 0);
    if (input.sellPricePiasters < totalCost && !input.confirmSellBelowCost) {
      throw new Error('سعر البيع أقل من التكلفة الإجمالية! يرجى التأكيد للمتابعة');
    }

    return this.db.transaction(() => {
      const su = this.db.prepare('SELECT * FROM serial_units WHERE id = ?').get(input.serialUnitId) as Record<string, unknown> | undefined;
      if (!su || su.status !== 'pending_pricing') {
        throw new Error('الجهاز غير موجود في قائمة انتظار التسعير');
      }

      this.db
        .prepare(
          `UPDATE serial_units SET
            cost_piasters = ?, repair_cost_piasters = ?, sell_price_piasters = ?, warranty_days = ?,
            status = 'in_stock', approved_by_user_id = ?, updated_at = datetime('now', 'localtime')
           WHERE id = ?`
        )
        .run(input.costPiasters, input.repairCostPiasters ?? 0, input.sellPricePiasters, input.warrantyDays, actor.id, input.serialUnitId);

      this.db
        .prepare(
          "INSERT INTO payments (reference_type, reference_id, shift_id, method, amount_piasters, external_ref, user_id) VALUES ('used_purchase', ?, ?, ?, ?, ?, ?)"
        )
        .run(input.serialUnitId, input.shiftId, input.paymentMethod, -input.costPiasters, String(su.serial_number), actor.id);

      if (su.product_id) {
        this.db
          .prepare(
            "INSERT INTO stock_movements (product_id, serial_unit_id, type, qty_delta, reference_type, reference_id, user_id, notes) VALUES (?, ?, 'used_in', 1, 'used_purchase', ?, ?, 'اعتماد مستعمل')"
          )
          .run(Number(su.product_id), input.serialUnitId, input.serialUnitId, actor.id);
      }

      this.authRepo.logAudit(actor.id, actor.name, 'used.approve_purchase', 'serial_unit', String(input.serialUnitId), {
        costPiasters: input.costPiasters,
        sellPricePiasters: input.sellPricePiasters,
      });

      return this.inventoryRepo.listSerialUnits({ includeCost: true }).find((u) => u.id === input.serialUnitId)!;
    })();
  }

  updateUsedDevicePricing(
    actor: User,
    serialUnitId: number,
    input: { sellPricePiasters: number; repairCostPiasters: number }
  ): SerialUnit {
    if (actor.role !== 'manager') throw new Error('تعديل سعر الجهاز المستعمل بعد الإضافة متاح للمدير فقط');
    const existing = this.db.prepare('SELECT * FROM serial_units WHERE id = ?').get(serialUnitId) as Record<string, unknown> | undefined;
    if (!existing) throw new Error('الجهاز غير موجود');

    this.db
      .prepare("UPDATE serial_units SET sell_price_piasters = ?, repair_cost_piasters = ?, updated_at = datetime('now', 'localtime') WHERE id = ?")
      .run(input.sellPricePiasters, input.repairCostPiasters, serialUnitId);

    this.authRepo.logAudit(actor.id, actor.name, 'used.price_edit', 'serial_unit', String(serialUnitId), {
      oldSellPrice: Number(existing.sell_price_piasters),
      newSellPrice: input.sellPricePiasters,
      oldRepairCost: Number(existing.repair_cost_piasters),
      newRepairCost: input.repairCostPiasters,
    });

    return this.inventoryRepo.listSerialUnits({ includeCost: true }).find((u) => u.id === serialUnitId)!;
  }

  getDecryptedSellerIdPhoto(actor: User, serialUnitId: number): string | null {
    if (actor.role !== 'manager') {
      throw new Error('صور بطاقات العملاء بيانات حساسة يطلع عليها المدير فقط');
    }
    const row = this.db.prepare('SELECT seller_id_photo_enc_path FROM serial_units WHERE id = ?').get(serialUnitId) as
      | { seller_id_photo_enc_path: string | null }
      | undefined;
    if (!row?.seller_id_photo_enc_path) return null;
    this.authRepo.logAudit(actor.id, actor.name, 'used.view_id_photo', 'serial_unit', String(serialUnitId), {});
    return decryptFileToDataUrl(row.seller_id_photo_enc_path, this.masterKey);
  }

  private hydratePurchase(r: Record<string, unknown>): Purchase {
    const id = Number(r.id);
    const lines = this.db
      .prepare(
        `SELECT pl.*, pr.name as product_name, pr.barcode
         FROM purchase_lines pl
         JOIN products pr ON pr.id = pl.product_id
         WHERE pl.purchase_id = ? ORDER BY pl.id ASC`
      )
      .all(id) as Array<Record<string, unknown>>;

    return {
      id,
      invoiceNumber: String(r.invoice_number),
      supplierInvoiceNo: String(r.supplier_invoice_no),
      partyId: Number(r.party_id),
      partyName: String(r.party_name),
      shiftId: r.shift_id !== null ? Number(r.shift_id) : null,
      userId: Number(r.user_id),
      userName: String(r.user_name),
      shippingCostPiasters: Number(r.shipping_cost_piasters),
      totalPiasters: Number(r.total_piasters),
      paidPiasters: Number(r.paid_piasters),
      paymentMethod: r.payment_method as PaymentMethod,
      status: r.status as Purchase['status'],
      notes: r.notes ? String(r.notes) : null,
      createdAt: String(r.created_at),
      lines: lines.map((l) => ({
        id: Number(l.id),
        productId: Number(l.product_id),
        productName: String(l.product_name),
        barcode: String(l.barcode),
        qty: Number(l.qty),
        costPiasters: Number(l.cost_piasters),
        sellPricePiasters: Number(l.sell_price_piasters),
        batchNumber: l.batch_number ? String(l.batch_number) : null,
        expiryDate: l.expiry_date ? String(l.expiry_date) : null,
      })),
    };
  }
}
