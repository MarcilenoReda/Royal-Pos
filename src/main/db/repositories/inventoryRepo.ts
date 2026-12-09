import type Database from 'better-sqlite3';
import type { Product, SerialUnit, StockBatch, StocktakeSessionItem, User } from '../../../shared/types';
import type { AuthRepository } from './authRepo';

export interface ScanLookupResult {
  kind: 'serial_unit' | 'product' | 'not_found';
  product?: Product;
  serialUnit?: SerialUnit;
}

export class InventoryRepository {
  constructor(
    private db: Database.Database,
    private authRepo: AuthRepository
  ) {}

  listProducts(filters?: { search?: string; category?: string; limit?: number; includeCost?: boolean }): Product[] {
    const search = filters?.search?.trim() ?? '';
    const category = filters?.category?.trim() ?? '';
    const limit = filters?.limit ?? 200;
    const includeCost = filters?.includeCost ?? true;

    const conditions: string[] = ['p.is_active = 1'];
    const params: unknown[] = [];

    if (category && category !== 'الكل') {
      conditions.push('p.category = ?');
      params.push(category);
    }
    if (search) {
      conditions.push('(p.barcode = ? OR p.name LIKE ? OR p.barcode LIKE ? OR p.flavor LIKE ?)');
      params.push(search, `%${search}%`, `${search}%`, `%${search}%`);
    }

    const sql = `
      SELECT
        p.*,
        COALESCE((SELECT SUM(b.qty) FROM stock_batches b WHERE b.product_id = p.id AND b.qty > 0), 0) AS batch_qty,
        (SELECT MIN(b.expiry_date) FROM stock_batches b WHERE b.product_id = p.id AND b.qty > 0 AND b.expiry_date IS NOT NULL) AS nearest_expiry,
        COALESCE((SELECT COUNT(*) FROM serial_units su WHERE su.product_id = p.id AND su.status = 'in_stock' AND su.is_used = 1), 0) AS used_count
      FROM products p
      WHERE ${conditions.join(' AND ')}
      ORDER BY CASE WHEN p.barcode = ? THEN 0 ELSE 1 END, p.id ASC
      LIMIT ?
    `;

    const rows = this.db.prepare(sql).all(...params, search, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapProduct(r, includeCost));
  }

  /**
   * Fast barcode/serial lookup (< 5ms even with 10,000+ products).
   */
  scanCode(code: string, includeCost = true): ScanLookupResult {
    const clean = code.trim();
    if (!clean) return { kind: 'not_found' };

    // 1. Check exact serial unit barcode or serial number
    const suRow = this.db
      .prepare('SELECT * FROM serial_units WHERE (barcode = ? OR serial_number = ?) AND status = \'in_stock\' LIMIT 1')
      .get(clean, clean) as Record<string, unknown> | undefined;

    if (suRow) {
      const serialUnit = this.mapSerialUnit(suRow, includeCost);
      let product: Product | undefined;
      if (serialUnit.productId) {
        product = this.getProductById(serialUnit.productId, includeCost) ?? undefined;
      }
      return { kind: 'serial_unit', serialUnit, product };
    }

    // 2. Check exact product barcode
    const prodRow = this.db
      .prepare(
        `SELECT p.*,
          COALESCE((SELECT SUM(b.qty) FROM stock_batches b WHERE b.product_id = p.id AND b.qty > 0), 0) AS batch_qty,
          (SELECT MIN(b.expiry_date) FROM stock_batches b WHERE b.product_id = p.id AND b.qty > 0 AND b.expiry_date IS NOT NULL) AS nearest_expiry,
          COALESCE((SELECT COUNT(*) FROM serial_units su WHERE su.product_id = p.id AND su.status = 'in_stock' AND su.is_used = 1), 0) AS used_count
         FROM products p WHERE p.barcode = ? AND p.is_active = 1 LIMIT 1`
      )
      .get(clean) as Record<string, unknown> | undefined;

    if (prodRow) {
      return { kind: 'product', product: this.mapProduct(prodRow, includeCost) };
    }

    return { kind: 'not_found' };
  }

  getProductById(id: number, includeCost = true): Product | null {
    const row = this.db
      .prepare(
        `SELECT p.*,
          COALESCE((SELECT SUM(b.qty) FROM stock_batches b WHERE b.product_id = p.id AND b.qty > 0), 0) AS batch_qty,
          (SELECT MIN(b.expiry_date) FROM stock_batches b WHERE b.product_id = p.id AND b.qty > 0 AND b.expiry_date IS NOT NULL) AS nearest_expiry,
          COALESCE((SELECT COUNT(*) FROM serial_units su WHERE su.product_id = p.id AND su.status = 'in_stock' AND su.is_used = 1), 0) AS used_count
         FROM products p WHERE p.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapProduct(row, includeCost) : null;
  }

  upsertProduct(
    actor: User,
    input: {
      id?: number;
      name: string;
      barcode?: string;
      category: string;
      sellPricePiasters: number;
      costPiasters: number;
      minStock: number;
      isSerialized: boolean;
      trackExpiry: boolean;
      flavor?: string | null;
      nicotine?: string | null;
      volume?: string | null;
      resistance?: string | null;
      color?: string | null;
      etaCode?: string | null;
      initialQty?: number;
      initialExpiryDate?: string | null;
    }
  ): Product {
    const barcode = input.barcode?.trim() || this.generateInternalBarcode();
    if (input.id) {
      const existing = this.getProductById(input.id, true);
      if (!existing) throw new Error('الصنف غير موجود');
      if (existing.sellPricePiasters !== input.sellPricePiasters && actor.role !== 'manager') {
        throw new Error('تعديل سعر البيع متاح للمدير فقط');
      }
      this.db
        .prepare(
          `UPDATE products SET
            name = ?, barcode = ?, category = ?, sell_price_piasters = ?, cost_piasters = ?,
            min_stock = ?, is_serialized = ?, track_expiry = ?, flavor = ?, nicotine = ?,
            volume = ?, resistance = ?, color = ?, eta_code = ?, updated_at = datetime('now', 'localtime')
           WHERE id = ?`
        )
        .run(
          input.name.trim(),
          barcode,
          input.category,
          input.sellPricePiasters,
          input.costPiasters,
          input.minStock,
          input.isSerialized ? 1 : 0,
          input.trackExpiry ? 1 : 0,
          input.flavor ?? null,
          input.nicotine ?? null,
          input.volume ?? null,
          input.resistance ?? null,
          input.color ?? null,
          input.etaCode ?? `EG-RS-${barcode}`,
          input.id
        );
      if (existing.sellPricePiasters !== input.sellPricePiasters) {
        this.authRepo.logAudit(actor.id, actor.name, 'product.price_change', 'product', String(input.id), {
          oldPrice: existing.sellPricePiasters,
          newPrice: input.sellPricePiasters,
        });
      }
      return this.getProductById(input.id, true)!;
    }

    return this.db.transaction(() => {
      const res = this.db
        .prepare(
          `INSERT INTO products (
            name, barcode, category, sell_price_piasters, cost_piasters, min_stock,
            is_serialized, track_expiry, flavor, nicotine, volume, resistance, color, eta_code
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.name.trim(),
          barcode,
          input.category,
          input.sellPricePiasters,
          input.costPiasters,
          input.minStock,
          input.isSerialized ? 1 : 0,
          input.trackExpiry ? 1 : 0,
          input.flavor ?? null,
          input.nicotine ?? null,
          input.volume ?? null,
          input.resistance ?? null,
          input.color ?? null,
          input.etaCode ?? `EG-RS-${barcode}`
        );
      const productId = Number(res.lastInsertRowid);
      if (input.initialQty && input.initialQty > 0) {
        const batchRes = this.db
          .prepare('INSERT INTO stock_batches (product_id, batch_number, qty, expiry_date, cost_piasters) VALUES (?, ?, ?, ?, ?)')
          .run(productId, 'INIT', input.initialQty, input.initialExpiryDate ?? null, input.costPiasters);
        this.db
          .prepare(
            "INSERT INTO stock_movements (product_id, batch_id, type, qty_delta, reference_type, reference_id, user_id, notes) VALUES (?, ?, 'adjustment', ?, 'product_init', ?, ?, 'رصيد افتتاحي')"
          )
          .run(productId, Number(batchRes.lastInsertRowid), input.initialQty, productId, actor.id);
      }
      this.authRepo.logAudit(actor.id, actor.name, 'product.create', 'product', String(productId), { name: input.name, barcode });
      return this.getProductById(productId, true)!;
    })();
  }

  generateInternalBarcode(): string {
    const rand = Math.floor(100000 + Math.random() * 900000);
    return `200${Date.now().toString().slice(-6)}${rand.toString().slice(0, 3)}`;
  }

  getInventoryKPIs(includeCost = true): {
    totalProducts: number;
    categoryCount: number;
    totalStockValuePiasters: number;
    lowStockCount: number;
    expiringSoonCount: number;
  } {
    const stats = this.db
      .prepare(
        `SELECT
          COUNT(*) as total_products,
          COUNT(DISTINCT category) as category_count
         FROM products WHERE is_active = 1`
      )
      .get() as { total_products: number; category_count: number };

    const valueRow = this.db
      .prepare(
        `SELECT
          COALESCE(SUM(b.qty * p.cost_piasters), 0) as new_val,
          COALESCE((SELECT SUM(su.cost_piasters) FROM serial_units su WHERE su.status = 'in_stock' AND su.is_used = 1), 0) as used_val
         FROM stock_batches b
         JOIN products p ON p.id = b.product_id
         WHERE b.qty > 0 AND p.is_active = 1`
      )
      .get() as { new_val: number; used_val: number };

    const lowStock = this.db
      .prepare(
        `SELECT COUNT(*) as cnt FROM (
          SELECT p.id, p.min_stock,
            COALESCE((SELECT SUM(b.qty) FROM stock_batches b WHERE b.product_id = p.id AND b.qty > 0), 0) as qty
          FROM products p WHERE p.is_active = 1
        ) t WHERE t.qty <= t.min_stock`
      )
      .get() as { cnt: number };

    const expiringSoon = this.db
      .prepare(
        `SELECT COUNT(DISTINCT product_id) as cnt FROM stock_batches
         WHERE qty > 0 AND expiry_date IS NOT NULL
         AND date(expiry_date) <= date('now', '+90 days')`
      )
      .get() as { cnt: number };

    return {
      totalProducts: stats.total_products,
      categoryCount: stats.category_count,
      totalStockValuePiasters: includeCost ? valueRow.new_val + valueRow.used_val : 0,
      lowStockCount: lowStock.cnt,
      expiringSoonCount: expiringSoon.cnt,
    };
  }

  listBatchesForProduct(productId: number): StockBatch[] {
    const rows = this.db
      .prepare('SELECT * FROM stock_batches WHERE product_id = ? AND qty > 0 ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date ASC, id ASC')
      .all(productId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      productId: Number(r.product_id),
      batchNumber: String(r.batch_number),
      qty: Number(r.qty),
      expiryDate: r.expiry_date ? String(r.expiry_date) : null,
      costPiasters: Number(r.cost_piasters),
      createdAt: String(r.created_at),
    }));
  }

  listSerialUnits(filters?: { productId?: number; onlyInStock?: boolean; onlyUsed?: boolean; status?: string; includeCost?: boolean }): SerialUnit[] {
    const conds: string[] = ['1=1'];
    const params: unknown[] = [];
    if (filters?.productId) {
      conds.push('su.product_id = ?');
      params.push(filters.productId);
    }
    if (filters?.onlyInStock) {
      conds.push("su.status = 'in_stock'");
    }
    if (filters?.status) {
      conds.push('su.status = ?');
      params.push(filters.status);
    }
    if (filters?.onlyUsed !== undefined) {
      conds.push('su.is_used = ?');
      params.push(filters.onlyUsed ? 1 : 0);
    }
    const rows = this.db
      .prepare(
        `SELECT su.*, p.name as seller_name, p.phone as seller_phone, p.national_id as seller_national_id
         FROM serial_units su
         LEFT JOIN parties p ON p.id = su.seller_party_id
         WHERE ${conds.join(' AND ')}
         ORDER BY su.id DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapSerialUnit(r, filters?.includeCost ?? true));
  }

  checkSerialHistory(serialNumber: string): SerialUnit[] {
    const rows = this.db
      .prepare(
        `SELECT su.*, p.name as seller_name, p.phone as seller_phone, p.national_id as seller_national_id
         FROM serial_units su
         LEFT JOIN parties p ON p.id = su.seller_party_id
         WHERE LOWER(su.serial_number) = LOWER(?)
         ORDER BY su.id DESC`
      )
      .all(serialNumber.trim()) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapSerialUnit(r, true));
  }

  recordDamagedStock(actor: User, input: { productId: number; batchId?: number | null; qty: number; reason: string }): void {
    if (input.qty <= 0) throw new Error('الكمية يجب أن تكون أكبر من صفر');
    if (!input.reason.trim()) throw new Error('يرجى كتابة سبب الإتلاف');

    this.db.transaction(() => {
      let remaining = input.qty;
      const batches = input.batchId
        ? (this.db.prepare('SELECT * FROM stock_batches WHERE id = ? AND qty > 0').all(input.batchId) as Array<Record<string, unknown>>)
        : (this.db
            .prepare('SELECT * FROM stock_batches WHERE product_id = ? AND qty > 0 ORDER BY id ASC')
            .all(input.productId) as Array<Record<string, unknown>>);

      const available = batches.reduce((acc, b) => acc + Number(b.qty), 0);
      if (available < remaining) {
        throw new Error(`الكمية المتاحة (${available}) أقل من الكمية المطلوب إتلافها`);
      }

      for (const b of batches) {
        if (remaining <= 0) break;
        const deduct = Math.min(remaining, Number(b.qty));
        this.db.prepare('UPDATE stock_batches SET qty = qty - ? WHERE id = ?').run(deduct, Number(b.id));
        this.db
          .prepare(
            "INSERT INTO stock_movements (product_id, batch_id, type, qty_delta, reference_type, reference_id, user_id, notes) VALUES (?, ?, 'damaged', ?, 'damaged_record', NULL, ?, ?)"
          )
          .run(input.productId, Number(b.id), -deduct, actor.id, input.reason);
        remaining -= deduct;
      }

      this.authRepo.logAudit(actor.id, actor.name, 'inventory.damaged', 'product', String(input.productId), {
        qty: input.qty,
        reason: input.reason,
      });
    })();
  }

  applyStocktake(actor: User, items: StocktakeSessionItem[], managerApprover?: User): void {
    const approver = actor.role === 'manager' ? actor : managerApprover;
    if (!approver || approver.role !== 'manager') {
      throw new Error('اعتماد تسوية الجرد يتطلب صلاحية المدير');
    }

    this.db.transaction(() => {
      for (const item of items) {
        const diff = item.countedQty - item.systemQty;
        if (diff === 0) continue;

        if (diff > 0) {
          const prod = this.getProductById(item.productId, true);
          const batchRes = this.db
            .prepare('INSERT INTO stock_batches (product_id, batch_number, qty, cost_piasters) VALUES (?, ?, ?, ?)')
            .run(item.productId, `ADJ-${Date.now()}`, diff, prod?.costPiasters ?? 0);
          this.db
            .prepare(
              "INSERT INTO stock_movements (product_id, batch_id, type, qty_delta, reference_type, user_id, notes) VALUES (?, ?, 'adjustment', ?, 'stocktake', ?, ?)"
            )
            .run(item.productId, Number(batchRes.lastInsertRowid), diff, actor.id, `جرد مخزون (اعتماد: ${approver.name})`);
        } else {
          let toDeduct = Math.abs(diff);
          const batches = this.db
            .prepare('SELECT * FROM stock_batches WHERE product_id = ? AND qty > 0 ORDER BY id ASC')
            .all(item.productId) as Array<Record<string, unknown>>;
          for (const b of batches) {
            if (toDeduct <= 0) break;
            const take = Math.min(toDeduct, Number(b.qty));
            this.db.prepare('UPDATE stock_batches SET qty = qty - ? WHERE id = ?').run(take, Number(b.id));
            this.db
              .prepare(
                "INSERT INTO stock_movements (product_id, batch_id, type, qty_delta, reference_type, user_id, notes) VALUES (?, ?, 'adjustment', ?, 'stocktake', ?, ?)"
              )
              .run(item.productId, Number(b.id), -take, actor.id, `جرد مخزون (اعتماد: ${approver.name})`);
            toDeduct -= take;
          }
        }
      }

      this.authRepo.logAudit(actor.id, actor.name, 'inventory.stocktake_approved', 'stocktake', null, {
        approvedBy: approver.name,
        adjustedCount: items.filter((i) => i.countedQty !== i.systemQty).length,
      });
    })();
  }

  importProductsBulk(
    actor: User,
    rows: Array<{
      name: string;
      barcode?: string;
      category?: string;
      sellPricePiasters: number;
      costPiasters: number;
      qty: number;
      minStock?: number;
      flavor?: string;
      nicotine?: string;
      volume?: string;
      resistance?: string;
      color?: string;
      expiryDate?: string;
    }>
  ): { inserted: number; updated: number } {
    let inserted = 0;
    let updated = 0;

    this.db.transaction(() => {
      for (const r of rows) {
        if (!r.name?.trim()) continue;
        const barcode = r.barcode?.trim() || this.generateInternalBarcode();
        const existing = this.db.prepare('SELECT id FROM products WHERE barcode = ?').get(barcode) as { id: number } | undefined;
        if (existing) {
          this.db
            .prepare(
              `UPDATE products SET name = ?, category = ?, sell_price_piasters = ?, cost_piasters = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
            )
            .run(r.name.trim(), r.category || 'إكسسوارات', r.sellPricePiasters, r.costPiasters, existing.id);
          if (r.qty > 0) {
            this.db
              .prepare('INSERT INTO stock_batches (product_id, batch_number, qty, expiry_date, cost_piasters) VALUES (?, ?, ?, ?, ?)')
              .run(existing.id, `IMP-${Date.now()}`, r.qty, r.expiryDate ?? null, r.costPiasters);
          }
          updated++;
        } else {
          const cat = r.category || 'إكسسوارات';
          const res = this.db
            .prepare(
              `INSERT INTO products (name, barcode, category, sell_price_piasters, cost_piasters, min_stock, is_serialized, track_expiry, flavor, nicotine, volume, resistance, color, eta_code)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              r.name.trim(),
              barcode,
              cat,
              r.sellPricePiasters,
              r.costPiasters,
              r.minStock ?? 5,
              cat === 'أجهزة' ? 1 : 0,
              cat === 'سوائل' ? 1 : 0,
              r.flavor ?? null,
              r.nicotine ?? null,
              r.volume ?? null,
              r.resistance ?? null,
              r.color ?? null,
              `EG-RS-${barcode}`
            );
          const pid = Number(res.lastInsertRowid);
          if (r.qty > 0) {
            this.db
              .prepare('INSERT INTO stock_batches (product_id, batch_number, qty, expiry_date, cost_piasters) VALUES (?, ?, ?, ?, ?)')
              .run(pid, `IMP-${Date.now()}`, r.qty, r.expiryDate ?? null, r.costPiasters);
          }
          inserted++;
        }
      }
      this.authRepo.logAudit(actor.id, actor.name, 'inventory.excel_import', 'product', null, { inserted, updated });
    })();

    return { inserted, updated };
  }

  mapProduct(r: Record<string, unknown>, includeCost: boolean): Product {
    return {
      id: Number(r.id),
      name: String(r.name),
      barcode: String(r.barcode),
      category: String(r.category),
      sellPricePiasters: Number(r.sell_price_piasters),
      costPiasters: includeCost ? Number(r.cost_piasters) : 0,
      minStock: Number(r.min_stock),
      isSerialized: Boolean(r.is_serialized),
      trackExpiry: Boolean(r.track_expiry),
      flavor: r.flavor ? String(r.flavor) : null,
      nicotine: r.nicotine ? String(r.nicotine) : null,
      volume: r.volume ? String(r.volume) : null,
      resistance: r.resistance ? String(r.resistance) : null,
      color: r.color ? String(r.color) : null,
      etaCode: r.eta_code ? String(r.eta_code) : null,
      isActive: Boolean(r.is_active),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      stockQty: r.batch_qty !== undefined ? Number(r.batch_qty) : undefined,
      nearestExpiry: r.nearest_expiry ? String(r.nearest_expiry) : null,
      usedAvailableCount: r.used_count !== undefined ? Number(r.used_count) : undefined,
    };
  }

  mapSerialUnit(r: Record<string, unknown>, includeCost: boolean): SerialUnit {
    return {
      id: Number(r.id),
      productId: r.product_id !== null ? Number(r.product_id) : null,
      productName: String(r.product_name),
      serialNumber: String(r.serial_number),
      barcode: String(r.barcode),
      color: r.color ? String(r.color) : null,
      accessories: r.accessories ? String(r.accessories) : null,
      isUsed: Boolean(r.is_used),
      conditionRating: (r.condition_rating as SerialUnit['conditionRating']) ?? null,
      inspection: r.inspection_json ? JSON.parse(String(r.inspection_json)) : null,
      repairCostPiasters: includeCost ? Number(r.repair_cost_piasters) : 0,
      costPiasters: includeCost ? Number(r.cost_piasters) : 0,
      sellPricePiasters: Number(r.sell_price_piasters),
      warrantyDays: Number(r.warranty_days),
      status: r.status as SerialUnit['status'],
      sellerPartyId: r.seller_party_id !== null ? Number(r.seller_party_id) : null,
      sellerName: r.seller_name ? String(r.seller_name) : undefined,
      sellerPhone: r.seller_phone ? String(r.seller_phone) : undefined,
      sellerNationalId: r.seller_national_id ? String(r.seller_national_id) : undefined,
      hasIdPhoto: Boolean(r.seller_id_photo_enc_path),
      devicePhotos: JSON.parse(String(r.device_photos_json || '[]')),
      approvedByUserId: r.approved_by_user_id !== null ? Number(r.approved_by_user_id) : null,
      createdByUserId: Number(r.created_by_user_id),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }
}
