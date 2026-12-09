import type Database from 'better-sqlite3';
import type { PaymentEntry, PaymentRecord, Sale, SaleLine, SaleLineInput, User } from '../../../shared/types';
import type { AuthRepository } from './authRepo';

export class SalesRepository {
  constructor(
    private db: Database.Database,
    private authRepo: AuthRepository
  ) {}

  createOrCompleteSale(
    actor: User,
    input: {
      shiftId: number | null;
      partyId?: number | null;
      lines: SaleLineInput[];
      invoiceDiscountPiasters?: number;
      taxRatePercent?: number;
      taxEnabled?: boolean;
      payments: PaymentEntry[];
      ageVerified?: boolean;
      holdOnly?: boolean;
      heldSaleIdToReplace?: number | null;
      managerApprover?: User;
      notes?: string | null;
    }
  ): Sale {
    if (!input.lines.length) throw new Error('لا توجد أصناف في الفاتورة');

    return this.db.transaction(() => {
      if (input.heldSaleIdToReplace) {
        const existingHeld = this.db
          .prepare("SELECT id FROM sales WHERE id = ? AND status = 'held'")
          .get(input.heldSaleIdToReplace) as { id: number } | undefined;
        if (existingHeld) {
          this.db.prepare('DELETE FROM sales WHERE id = ?').run(existingHeld.id);
        }
      }

      const invoiceDiscount = Math.max(0, input.invoiceDiscountPiasters ?? 0);
      let subtotal = 0;

      interface PreparedLine {
        input: SaleLineInput;
        productName: string;
        isUsed: boolean;
        conditionSnapshot: string | null;
        unitCostPiasters: number;
        warrantyDays: number;
        warrantyEndsAt: string | null;
        batchDeductions: Array<{ batchId: number; qty: number }>;
      }

      const preparedLines: PreparedLine[] = [];

      for (const line of input.lines) {
        if (line.qty <= 0) throw new Error('الكمية يجب أن تكون أكبر من صفر');
        const product = this.db.prepare('SELECT * FROM products WHERE id = ? AND is_active = 1').get(line.productId) as
          | Record<string, unknown>
          | undefined;
        if (!product) throw new Error(`الصنف غير موجود (#${line.productId})`);

        const lineGross = line.unitPricePiasters * line.qty;
        const lineDiscount = Math.max(0, Math.min(lineGross, line.discountPiasters || 0));
        subtotal += lineGross - lineDiscount;

        if (input.holdOnly) {
          preparedLines.push({
            input: { ...line, discountPiasters: lineDiscount },
            productName: String(product.name),
            isUsed: false,
            conditionSnapshot: null,
            unitCostPiasters: Number(product.cost_piasters),
            warrantyDays: 0,
            warrantyEndsAt: null,
            batchDeductions: [],
          });
          continue;
        }

        if (line.serialUnitId) {
          if (line.qty !== 1) throw new Error('الجهاز المسلسل يباع بكمية 1 لكل وحدة');
          const su = this.db.prepare('SELECT * FROM serial_units WHERE id = ?').get(line.serialUnitId) as
            | Record<string, unknown>
            | undefined;
          if (!su || su.status !== 'in_stock') {
            throw new Error(`الجهاز بالسيريال المحدد غير متاح للبيع (${product.name})`);
          }
          const wDays = Number(su.warranty_days || 0);
          const wEnds = wDays > 0 ? new Date(Date.now() + wDays * 86400000).toISOString().slice(0, 10) : null;
          preparedLines.push({
            input: { ...line, discountPiasters: lineDiscount },
            productName: String(su.product_name || product.name),
            isUsed: Boolean(su.is_used),
            conditionSnapshot: su.condition_rating ? String(su.condition_rating) : null,
            unitCostPiasters: Number(su.cost_piasters) + Number(su.repair_cost_piasters || 0),
            warrantyDays: wDays,
            warrantyEndsAt: wEnds,
            batchDeductions: [],
          });

          // If this is a NEW serialized unit, also deduct 1 from stock_batches so batch count stays synced
          if (!Boolean(su.is_used)) {
            const batch = this.db
              .prepare('SELECT id, qty FROM stock_batches WHERE product_id = ? AND qty > 0 ORDER BY id ASC LIMIT 1')
              .get(line.productId) as { id: number; qty: number } | undefined;
            if (batch) {
              preparedLines[preparedLines.length - 1].batchDeductions.push({ batchId: batch.id, qty: 1 });
            }
          }
        } else {
          // Batch / normal stock check (FEFO, block expired e-liquids!)
          const today = new Date().toISOString().slice(0, 10);
          const batches = (
            line.batchId
              ? this.db.prepare('SELECT * FROM stock_batches WHERE id = ? AND qty > 0').all(line.batchId)
              : this.db
                  .prepare(
                    `SELECT * FROM stock_batches
                     WHERE product_id = ? AND qty > 0
                     ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date ASC, id ASC`
                  )
                  .all(line.productId)
          ) as Array<Record<string, unknown>>;

          const validBatches = batches.filter((b) => !b.expiry_date || String(b.expiry_date) >= today);
          const expiredQty = batches
            .filter((b) => b.expiry_date && String(b.expiry_date) < today)
            .reduce((s, b) => s + Number(b.qty), 0);
          const availableValid = validBatches.reduce((s, b) => s + Number(b.qty), 0);

          if (availableValid < line.qty) {
            if (expiredQty > 0) {
              throw new Error(`الصنف "${product.name}" منتهي الصلاحية ولا يمكن بيعه`);
            }
            throw new Error(`الكمية المتاحة من "${product.name}" هي ${availableValid} فقط`);
          }

          let remaining = line.qty;
          const deductions: Array<{ batchId: number; qty: number }> = [];
          for (const b of validBatches) {
            if (remaining <= 0) break;
            const take = Math.min(remaining, Number(b.qty));
            deductions.push({ batchId: Number(b.id), qty: take });
            remaining -= take;
          }

          preparedLines.push({
            input: { ...line, discountPiasters: lineDiscount },
            productName: String(product.name),
            isUsed: false,
            conditionSnapshot: null,
            unitCostPiasters: Number(product.cost_piasters),
            warrantyDays: 0,
            warrantyEndsAt: null,
            batchDeductions: deductions,
          });
        }
      }

      const totalLineDiscounts = preparedLines.reduce((s, l) => s + l.input.discountPiasters, 0);
      const grossBeforeAnyDiscount = subtotal + totalLineDiscounts;
      const totalDiscount = totalLineDiscounts + invoiceDiscount;

      if (!input.holdOnly && totalDiscount > 0) {
        const discountPct = grossBeforeAnyDiscount > 0 ? (totalDiscount / grossBeforeAnyDiscount) * 100 : 0;
        const effectiveActor = input.managerApprover?.role === 'manager' ? input.managerApprover : actor;
        if (effectiveActor.role !== 'manager' && discountPct > effectiveActor.maxDiscountPercent + 0.01) {
          throw new Error(`الخصم يتجاوز الحد المسموح للكاشير (${effectiveActor.maxDiscountPercent}%). يتطلب موافقة المدير`);
        }
      }

      const netAfterDiscount = Math.max(0, subtotal - invoiceDiscount);
      const taxPiasters = input.taxEnabled && input.taxRatePercent ? Math.round((netAfterDiscount * input.taxRatePercent) / 100) : 0;
      const totalPiasters = netAfterDiscount + taxPiasters;

      if (!input.holdOnly) {
        const paidSum = input.payments.reduce((s, p) => s + p.amountPiasters, 0);
        if (paidSum < totalPiasters) {
          throw new Error('المبلغ المدفوع أقل من إجمالي الفاتورة');
        }

        const creditAmount = input.payments.filter((p) => p.method === 'credit').reduce((s, p) => s + p.amountPiasters, 0);
        if (creditAmount > 0) {
          if (!input.partyId) throw new Error('البيع الآجل يتطلب اختيار عميل مسجل');
          const party = this.db.prepare('SELECT * FROM parties WHERE id = ?').get(input.partyId) as Record<string, unknown> | undefined;
          if (!party) throw new Error('العميل غير موجود');
          const limit = Number(party.credit_limit_piasters || 0);
          const currentBalance = Number(party.balance_piasters || 0);
          if (limit > 0 && currentBalance + creditAmount > limit) {
            throw new Error('البيع الآجل يتجاوز الحد الائتماني المسموح للعميل');
          }
          this.db.prepare('UPDATE parties SET balance_piasters = balance_piasters + ? WHERE id = ?').run(creditAmount, input.partyId);
        }
      }

      const seqRow = this.db.prepare('SELECT COALESCE(MAX(id), 1000) + 1 as next_id FROM sales').get() as { next_id: number };
      const invoiceNumber = input.holdOnly ? `HOLD-${seqRow.next_id}` : `RS-${String(seqRow.next_id).padStart(6, '0')}`;
      const status = input.holdOnly ? 'held' : 'completed';

      const saleRes = this.db
        .prepare(
          `INSERT INTO sales (invoice_number, shift_id, user_id, party_id, subtotal_piasters, discount_piasters, tax_piasters, total_piasters, status, age_verified, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          invoiceNumber,
          input.shiftId,
          actor.id,
          input.partyId ?? null,
          grossBeforeAnyDiscount,
          totalDiscount,
          taxPiasters,
          totalPiasters,
          status,
          input.ageVerified ? 1 : 0,
          input.notes ?? null
        );
      const saleId = Number(saleRes.lastInsertRowid);

      const insertLine = this.db.prepare(
        `INSERT INTO sale_lines (
          sale_id, product_id, serial_unit_id, batch_id, product_name_snapshot, is_used_snapshot,
          condition_snapshot, qty, unit_price_piasters, unit_cost_piasters, discount_piasters,
          line_total_piasters, warranty_days, warranty_ends_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const pl of preparedLines) {
        const lineTotal = pl.input.unitPricePiasters * pl.input.qty - pl.input.discountPiasters;
        const primaryBatchId = pl.batchDeductions[0]?.batchId ?? pl.input.batchId ?? null;

        insertLine.run(
          saleId,
          pl.input.productId,
          pl.input.serialUnitId ?? null,
          primaryBatchId,
          pl.productName,
          pl.isUsed ? 1 : 0,
          pl.conditionSnapshot,
          pl.input.qty,
          pl.input.unitPricePiasters,
          pl.unitCostPiasters,
          pl.input.discountPiasters,
          lineTotal,
          pl.warrantyDays,
          pl.warrantyEndsAt
        );

        if (!input.holdOnly) {
          if (pl.input.serialUnitId) {
            this.db.prepare("UPDATE serial_units SET status = 'sold', updated_at = datetime('now', 'localtime') WHERE id = ?").run(pl.input.serialUnitId);
            this.db
              .prepare(
                "INSERT INTO stock_movements (product_id, serial_unit_id, type, qty_delta, reference_type, reference_id, user_id) VALUES (?, ?, 'sale', -1, 'sale', ?, ?)"
              )
              .run(pl.input.productId, pl.input.serialUnitId, saleId, actor.id);
          }
          for (const bd of pl.batchDeductions) {
            this.db.prepare('UPDATE stock_batches SET qty = qty - ? WHERE id = ?').run(bd.qty, bd.batchId);
            if (!pl.input.serialUnitId) {
              this.db
                .prepare(
                  "INSERT INTO stock_movements (product_id, batch_id, type, qty_delta, reference_type, reference_id, user_id) VALUES (?, ?, 'sale', ?, 'sale', ?, ?)"
                )
                .run(pl.input.productId, bd.batchId, -bd.qty, saleId, actor.id);
            }
          }
        }
      }

      if (!input.holdOnly) {
        // Record net payments into drawer/methods (if cash overpaid for change, record net cash kept in drawer!)
        let cashPaid = 0;
        let nonCashPaid = 0;
        for (const p of input.payments) {
          if (p.amountPiasters <= 0) continue;
          if (p.method === 'cash') {
            cashPaid += p.amountPiasters;
          } else {
            nonCashPaid += p.amountPiasters;
            this.db
              .prepare(
                "INSERT INTO payments (reference_type, reference_id, shift_id, method, amount_piasters, external_ref, user_id) VALUES ('sale', ?, ?, ?, ?, ?, ?)"
              )
              .run(saleId, input.shiftId, p.method, p.amountPiasters, p.externalRef ?? null, actor.id);
          }
        }
        const netCashForSale = Math.max(0, Math.min(cashPaid, totalPiasters - nonCashPaid));
        if (netCashForSale > 0) {
          this.db
            .prepare(
              "INSERT INTO payments (reference_type, reference_id, shift_id, method, amount_piasters, external_ref, user_id) VALUES ('sale', ?, ?, 'cash', ?, NULL, ?)"
            )
            .run(saleId, input.shiftId, netCashForSale, actor.id);
        }

        if (totalDiscount > 0) {
          this.authRepo.logAudit(actor.id, actor.name, 'sale.discount', 'sale', String(saleId), {
            invoiceNumber,
            discountPiasters: totalDiscount,
            approvedBy: input.managerApprover?.name ?? actor.name,
          });
        }
      }

      return this.getSaleById(saleId)!;
    })();
  }

  listSales(filters?: { status?: string; search?: string; limit?: number }): Sale[] {
    const conds: string[] = ['1=1'];
    const params: unknown[] = [];
    if (filters?.status) {
      conds.push('s.status = ?');
      params.push(filters.status);
    } else {
      conds.push("s.status != 'held'");
    }
    if (filters?.search?.trim()) {
      const q = filters.search.trim();
      conds.push('(s.invoice_number LIKE ? OR p.name LIKE ? OR p.phone LIKE ?)');
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    const rows = this.db
      .prepare(
        `SELECT s.*, u.name as user_name, p.name as party_name
         FROM sales s
         LEFT JOIN users u ON u.id = s.user_id
         LEFT JOIN parties p ON p.id = s.party_id
         WHERE ${conds.join(' AND ')}
         ORDER BY s.id DESC
         LIMIT ?`
      )
      .all(...params, filters?.limit ?? 100) as Array<Record<string, unknown>>;
    return rows.map((r) => this.hydrateSale(r));
  }

  getSaleById(id: number): Sale | null {
    const row = this.db
      .prepare(
        `SELECT s.*, u.name as user_name, p.name as party_name
         FROM sales s
         LEFT JOIN users u ON u.id = s.user_id
         LEFT JOIN parties p ON p.id = s.party_id
         WHERE s.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.hydrateSale(row) : null;
  }

  getSaleByInvoiceNumber(invoiceNumber: string): Sale | null {
    const clean = invoiceNumber.trim().toUpperCase();
    const row = this.db
      .prepare(
        `SELECT s.*, u.name as user_name, p.name as party_name
         FROM sales s
         LEFT JOIN users u ON u.id = s.user_id
         LEFT JOIN parties p ON p.id = s.party_id
         WHERE UPPER(s.invoice_number) = ? OR CAST(s.id as TEXT) = ?
         LIMIT 1`
      )
      .get(clean, clean.replace(/^RS-0*/, '')) as Record<string, unknown> | undefined;
    return row ? this.hydrateSale(row) : null;
  }

  deleteHeldSale(id: number): void {
    const res = this.db.prepare("DELETE FROM sales WHERE id = ? AND status = 'held'").run(id);
    if (res.changes === 0) throw new Error('لا يمكن حذف إلا الفواتير المعلقة');
  }

  /**
   * Confirmed invoices are NEVER deleted; Manager reverses them with offsetting stock & payment movements.
   */
  reverseSale(actor: User, saleId: number, shiftId: number | null, reason: string): Sale {
    if (actor.role !== 'manager') throw new Error('إلغاء فاتورة محفوظة متاح للمدير فقط');
    if (!reason.trim()) throw new Error('يرجى كتابة سبب الإلغاء');

    return this.db.transaction(() => {
      const sale = this.getSaleById(saleId);
      if (!sale) throw new Error('الفاتورة غير موجودة');
      if (sale.status === 'held') throw new Error('الفاتورة معلقة وليست مؤكدة');
      if (sale.status === 'reversed') throw new Error('تم إلغاء هذه الفاتورة مسبقاً');

      for (const line of sale.lines) {
        const qtyToRestore = line.qty - line.returnedQty;
        if (qtyToRestore <= 0) continue;
        if (line.serialUnitId) {
          this.db.prepare("UPDATE serial_units SET status = 'in_stock', updated_at = datetime('now', 'localtime') WHERE id = ?").run(line.serialUnitId);
          this.db
            .prepare(
              "INSERT INTO stock_movements (product_id, serial_unit_id, type, qty_delta, reference_type, reference_id, user_id, notes) VALUES (?, ?, 'reversal', 1, 'sale_reversal', ?, ?, ?)"
            )
            .run(line.productId, line.serialUnitId, saleId, actor.id, reason);
        }
        if (line.batchId && !line.isUsedSnapshot) {
          this.db.prepare('UPDATE stock_batches SET qty = qty + ? WHERE id = ?').run(qtyToRestore, line.batchId);
          this.db
            .prepare(
              "INSERT INTO stock_movements (product_id, batch_id, type, qty_delta, reference_type, reference_id, user_id, notes) VALUES (?, ?, 'reversal', ?, 'sale_reversal', ?, ?, ?)"
            )
            .run(line.productId, line.batchId, qtyToRestore, saleId, actor.id, reason);
        }
      }

      for (const p of sale.payments) {
        if (p.method === 'credit' && sale.partyId) {
          this.db.prepare('UPDATE parties SET balance_piasters = MAX(0, balance_piasters - ?) WHERE id = ?').run(p.amountPiasters, sale.partyId);
        } else {
          this.db
            .prepare(
              "INSERT INTO payments (reference_type, reference_id, shift_id, method, amount_piasters, external_ref, user_id) VALUES ('return', ?, ?, ?, ?, ?, ?)"
            )
            .run(saleId, shiftId, p.method, -p.amountPiasters, `REV-${sale.invoiceNumber}`, actor.id);
        }
      }

      this.db.prepare("UPDATE sales SET status = 'reversed' WHERE id = ?").run(saleId);
      this.authRepo.logAudit(actor.id, actor.name, 'sale.void', 'sale', String(saleId), {
        invoiceNumber: sale.invoiceNumber,
        reason,
        totalPiasters: sale.totalPiasters,
      });

      return this.getSaleById(saleId)!;
    })();
  }

  private hydrateSale(r: Record<string, unknown>): Sale {
    const saleId = Number(r.id);
    const lineRows = this.db
      .prepare(
        `SELECT sl.*, su.serial_number
         FROM sale_lines sl
         LEFT JOIN serial_units su ON su.id = sl.serial_unit_id
         WHERE sl.sale_id = ? ORDER BY sl.id ASC`
      )
      .all(saleId) as Array<Record<string, unknown>>;

    const payRows = this.db
      .prepare("SELECT * FROM payments WHERE reference_type = 'sale' AND reference_id = ? ORDER BY id ASC")
      .all(saleId) as Array<Record<string, unknown>>;

    const lines: SaleLine[] = lineRows.map((l) => ({
      id: Number(l.id),
      saleId: Number(l.sale_id),
      productId: Number(l.product_id),
      serialUnitId: l.serial_unit_id !== null ? Number(l.serial_unit_id) : null,
      serialNumber: l.serial_number ? String(l.serial_number) : null,
      batchId: l.batch_id !== null ? Number(l.batch_id) : null,
      productNameSnapshot: String(l.product_name_snapshot),
      isUsedSnapshot: Boolean(l.is_used_snapshot),
      conditionSnapshot: l.condition_snapshot ? String(l.condition_snapshot) : null,
      qty: Number(l.qty),
      unitPricePiasters: Number(l.unit_price_piasters),
      unitCostPiasters: Number(l.unit_cost_piasters),
      discountPiasters: Number(l.discount_piasters),
      lineTotalPiasters: Number(l.line_total_piasters),
      warrantyDays: Number(l.warranty_days),
      warrantyEndsAt: l.warranty_ends_at ? String(l.warranty_ends_at) : null,
      returnedQty: Number(l.returned_qty),
    }));

    const payments: PaymentRecord[] = payRows.map((p) => ({
      id: Number(p.id),
      referenceType: p.reference_type as PaymentRecord['referenceType'],
      referenceId: Number(p.reference_id),
      shiftId: p.shift_id !== null ? Number(p.shift_id) : null,
      method: p.method as PaymentRecord['method'],
      amountPiasters: Number(p.amount_piasters),
      externalRef: p.external_ref ? String(p.external_ref) : undefined,
      userId: Number(p.user_id),
      createdAt: String(p.created_at),
    }));

    return {
      id: saleId,
      invoiceNumber: String(r.invoice_number),
      shiftId: r.shift_id !== null ? Number(r.shift_id) : null,
      userId: Number(r.user_id),
      userName: r.user_name ? String(r.user_name) : undefined,
      partyId: r.party_id !== null ? Number(r.party_id) : null,
      partyName: r.party_name ? String(r.party_name) : undefined,
      subtotalPiasters: Number(r.subtotal_piasters),
      discountPiasters: Number(r.discount_piasters),
      taxPiasters: Number(r.tax_piasters),
      totalPiasters: Number(r.total_piasters),
      status: r.status as Sale['status'],
      ageVerified: Boolean(r.age_verified),
      etaStatus: String(r.eta_status),
      etaUuid: r.eta_uuid ? String(r.eta_uuid) : null,
      notes: r.notes ? String(r.notes) : null,
      createdAt: String(r.created_at),
      lines,
      payments,
    };
  }
}
