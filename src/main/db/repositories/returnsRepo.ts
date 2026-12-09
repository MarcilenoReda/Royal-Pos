import type Database from 'better-sqlite3';
import type { PaymentMethod, ReturnLineInput, ReturnRecord, User } from '../../../shared/types';
import type { AuthRepository } from './authRepo';
import type { SalesRepository } from './salesRepo';

export class ReturnsRepository {
  constructor(
    private db: Database.Database,
    private authRepo: AuthRepository,
    private salesRepo: SalesRepository
  ) {}

  createReturn(
    actor: User,
    input: {
      originalSaleId: number;
      shiftId: number | null;
      lines: ReturnLineInput[];
      reason: string;
      refundMethod: PaymentMethod;
      isExchange?: boolean;
      exchangeSaleId?: number | null;
      managerApprover?: User;
    }
  ): ReturnRecord {
    if (actor.role === 'storekeeper') throw new Error('المرتجعات غير متاحة لأمين المخزن');
    const approver = actor.role === 'manager' ? actor : input.managerApprover;
    if (!approver || approver.role !== 'manager') {
      throw new Error('المرتجع والاستبدال يتطلب موافقة المدير');
    }
    if (!input.lines.length) throw new Error('يرجى اختيار صنف واحد على الأقل للإرجاع');
    if (!input.reason.trim()) throw new Error('يرجى تحديد سبب الإرجاع');

    return this.db.transaction(() => {
      const sale = this.salesRepo.getSaleById(input.originalSaleId);
      if (!sale) throw new Error('الفاتورة الأصلية غير موجودة');
      if (sale.status === 'held' || sale.status === 'reversed') {
        throw new Error('لا يمكن عمل مرتجع لفاتورة معلقة أو ملغاة');
      }

      let totalRefund = 0;
      const prepared: Array<{
        saleLineId: number;
        productId: number;
        serialUnitId: number | null;
        batchId: number | null;
        qty: number;
        refundAmount: number;
        disposition: 'restock' | 'damaged';
      }> = [];

      for (const reqLine of input.lines) {
        if (reqLine.qty <= 0) continue;
        const saleLine = sale.lines.find((l) => l.id === reqLine.saleLineId);
        if (!saleLine) throw new Error('بند الفاتورة غير موجود');

        const remainingReturnable = saleLine.qty - saleLine.returnedQty;
        if (reqLine.qty > remainingReturnable) {
          throw new Error(`الكمية المتاحة للإرجاع من "${saleLine.productNameSnapshot}" هي ${remainingReturnable}`);
        }

        // Pro-rata refund including line discount and proportional invoice discount
        const perUnitNet = Math.round(saleLine.lineTotalPiasters / saleLine.qty);
        const refundAmount = perUnitNet * reqLine.qty;
        totalRefund += refundAmount;

        prepared.push({
          saleLineId: saleLine.id,
          productId: saleLine.productId,
          serialUnitId: saleLine.serialUnitId,
          batchId: saleLine.batchId,
          qty: reqLine.qty,
          refundAmount,
          disposition: reqLine.disposition,
        });
      }

      if (!prepared.length) throw new Error('لم يتم تحديد كميات صالحة للإرجاع');

      const seq = (this.db.prepare('SELECT COALESCE(MAX(id), 0) + 1 as nxt FROM returns').get() as { nxt: number }).nxt;
      const returnNumber = `RET-${String(seq).padStart(5, '0')}`;

      const retRes = this.db
        .prepare(
          `INSERT INTO returns (return_number, original_sale_id, shift_id, user_id, approved_by_user_id, reason, total_refund_piasters, refund_method, is_exchange, exchange_sale_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          returnNumber,
          sale.id,
          input.shiftId,
          actor.id,
          approver.id,
          input.reason.trim(),
          totalRefund,
          input.refundMethod,
          input.isExchange ? 1 : 0,
          input.exchangeSaleId ?? null
        );
      const returnId = Number(retRes.lastInsertRowid);

      const insertRetLine = this.db.prepare(
        `INSERT INTO return_lines (return_id, sale_line_id, product_id, serial_unit_id, qty, refund_amount_piasters, disposition)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );

      for (const p of prepared) {
        insertRetLine.run(returnId, p.saleLineId, p.productId, p.serialUnitId, p.qty, p.refundAmount, p.disposition);
        this.db.prepare('UPDATE sale_lines SET returned_qty = returned_qty + ? WHERE id = ?').run(p.qty, p.saleLineId);

        if (p.serialUnitId) {
          const nextStatus = p.disposition === 'restock' ? 'in_stock' : 'damaged';
          this.db.prepare("UPDATE serial_units SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ?").run(nextStatus, p.serialUnitId);
        }

        if (p.disposition === 'restock') {
          if (p.batchId) {
            this.db.prepare('UPDATE stock_batches SET qty = qty + ? WHERE id = ?').run(p.qty, p.batchId);
          } else if (!p.serialUnitId) {
            this.db
              .prepare('INSERT INTO stock_batches (product_id, batch_number, qty, cost_piasters) VALUES (?, ?, ?, 0)')
              .run(p.productId, returnNumber, p.qty);
          }
          this.db
            .prepare(
              "INSERT INTO stock_movements (product_id, batch_id, serial_unit_id, type, qty_delta, reference_type, reference_id, user_id, notes) VALUES (?, ?, ?, 'return_restock', ?, 'return', ?, ?, ?)"
            )
            .run(p.productId, p.batchId, p.serialUnitId, p.qty, returnId, actor.id, input.reason);
        } else {
          this.db
            .prepare(
              "INSERT INTO stock_movements (product_id, batch_id, serial_unit_id, type, qty_delta, reference_type, reference_id, user_id, notes) VALUES (?, ?, ?, 'return_damaged', ?, 'return', ?, ?, ?)"
            )
            .run(p.productId, p.batchId, p.serialUnitId, -p.qty, returnId, actor.id, `تالف مرتجع: ${input.reason}`);
        }
      }

      // Check if sale is fully or partially returned
      const updatedSale = this.salesRepo.getSaleById(sale.id)!;
      const allReturned = updatedSale.lines.every((l) => l.returnedQty >= l.qty);
      this.db.prepare('UPDATE sales SET status = ? WHERE id = ?').run(allReturned ? 'returned' : 'partial_return', sale.id);

      if (input.refundMethod === 'credit' && sale.partyId) {
        this.db.prepare('UPDATE parties SET balance_piasters = MAX(0, balance_piasters - ?) WHERE id = ?').run(totalRefund, sale.partyId);
      } else {
        this.db
          .prepare(
            "INSERT INTO payments (reference_type, reference_id, shift_id, method, amount_piasters, external_ref, user_id) VALUES ('return', ?, ?, ?, ?, ?, ?)"
          )
          .run(returnId, input.shiftId, input.refundMethod, -totalRefund, returnNumber, actor.id);
      }

      this.authRepo.logAudit(actor.id, actor.name, 'sale.return', 'return', String(returnId), {
        returnNumber,
        originalInvoice: sale.invoiceNumber,
        totalRefund,
        approvedBy: approver.name,
      });

      return this.getReturnById(returnId)!;
    })();
  }

  listReturns(limit = 100): ReturnRecord[] {
    const rows = this.db
      .prepare(
        `SELECT r.*, s.invoice_number as original_invoice_number, u.name as user_name
         FROM returns r
         JOIN sales s ON s.id = r.original_sale_id
         JOIN users u ON u.id = r.user_id
         ORDER BY r.id DESC LIMIT ?`
      )
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.hydrateReturn(r));
  }

  getReturnById(id: number): ReturnRecord | null {
    const row = this.db
      .prepare(
        `SELECT r.*, s.invoice_number as original_invoice_number, u.name as user_name
         FROM returns r
         JOIN sales s ON s.id = r.original_sale_id
         JOIN users u ON u.id = r.user_id
         WHERE r.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.hydrateReturn(row) : null;
  }

  private hydrateReturn(r: Record<string, unknown>): ReturnRecord {
    const id = Number(r.id);
    const lines = this.db
      .prepare(
        `SELECT rl.*, pr.name as product_name
         FROM return_lines rl
         JOIN products pr ON pr.id = rl.product_id
         WHERE rl.return_id = ?`
      )
      .all(id) as Array<Record<string, unknown>>;

    return {
      id,
      returnNumber: String(r.return_number),
      originalSaleId: Number(r.original_sale_id),
      originalInvoiceNumber: String(r.original_invoice_number),
      shiftId: r.shift_id !== null ? Number(r.shift_id) : null,
      userId: Number(r.user_id),
      userName: String(r.user_name),
      approvedByUserId: r.approved_by_user_id !== null ? Number(r.approved_by_user_id) : null,
      reason: String(r.reason),
      totalRefundPiasters: Number(r.total_refund_piasters),
      refundMethod: r.refund_method as PaymentMethod,
      isExchange: Boolean(r.is_exchange),
      exchangeSaleId: r.exchange_sale_id !== null ? Number(r.exchange_sale_id) : null,
      createdAt: String(r.created_at),
      lines: lines.map((l) => ({
        id: Number(l.id),
        saleLineId: Number(l.sale_line_id),
        productId: Number(l.product_id),
        productName: String(l.product_name),
        serialUnitId: l.serial_unit_id !== null ? Number(l.serial_unit_id) : null,
        qty: Number(l.qty),
        refundAmountPiasters: Number(l.refund_amount_piasters),
        disposition: l.disposition as 'restock' | 'damaged',
      })),
    };
  }
}
