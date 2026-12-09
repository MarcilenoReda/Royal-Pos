import type Database from 'better-sqlite3';
import { DEFAULT_SETTINGS } from '../../../shared/constants';
import type { AppSettings, Expense, ReportsOverview, Shift, ShiftDrawerSummary, User } from '../../../shared/types';
import type { AuthRepository } from './authRepo';

export class ShiftsReportsRepository {
  constructor(
    private db: Database.Database,
    private authRepo: AuthRepository
  ) {}

  getOpenShift(): Shift | null {
    const row = this.db
      .prepare(
        `SELECT sh.*, u.name as user_name
         FROM shifts sh JOIN users u ON u.id = sh.user_id
         WHERE sh.status = 'open' ORDER BY sh.id DESC LIMIT 1`
      )
      .get() as Record<string, unknown> | undefined;
    return row ? this.mapShift(row) : null;
  }

  listClosedShifts(limit = 50): Shift[] {
    const rows = this.db
      .prepare(
        `SELECT sh.*, u.name as user_name
         FROM shifts sh JOIN users u ON u.id = sh.user_id
         WHERE sh.status = 'closed' ORDER BY sh.id DESC LIMIT ?`
      )
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapShift(r));
  }

  openShift(actor: User, openingCashPiasters: number): Shift {
    const existing = this.getOpenShift();
    if (existing) return existing;
    const res = this.db
      .prepare("INSERT INTO shifts (user_id, opening_cash_piasters, status) VALUES (?, ?, 'open')")
      .run(actor.id, Math.max(0, openingCashPiasters));
    const shift = this.getShiftById(Number(res.lastInsertRowid))!;
    this.authRepo.logAudit(actor.id, actor.name, 'shift.open', 'shift', String(shift.id), { openingCashPiasters });
    return shift;
  }

  getShiftById(id: number): Shift | null {
    const row = this.db
      .prepare('SELECT sh.*, u.name as user_name FROM shifts sh JOIN users u ON u.id = sh.user_id WHERE sh.id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapShift(row) : null;
  }

  getShiftDrawerSummary(shiftId: number): ShiftDrawerSummary {
    const shift = this.getShiftById(shiftId);
    if (!shift) throw new Error('الوردية غير موجودة');

    const sumCashByType = (refType: string, signFilter: 'pos' | 'neg' | 'all'): number => {
      const signSql = signFilter === 'pos' ? 'AND amount_piasters > 0' : signFilter === 'neg' ? 'AND amount_piasters < 0' : '';
      const row = this.db
        .prepare(
          `SELECT COALESCE(SUM(ABS(amount_piasters)), 0) as total
           FROM payments WHERE shift_id = ? AND method = 'cash' AND reference_type = ? ${signSql}`
        )
        .get(shiftId, refType) as { total: number };
      return Number(row.total);
    };

    const cashSalesPiasters = sumCashByType('sale', 'pos');
    const customerCashCollectionsPiasters = sumCashByType('party_settlement', 'pos');
    const cashReturnsPiasters = sumCashByType('return', 'neg');
    const supplierCashPaymentsPiasters = sumCashByType('purchase', 'neg') + sumCashByType('party_settlement', 'neg');
    const usedDeviceCashPurchasesPiasters = sumCashByType('used_purchase', 'neg');

    const expRow = this.db
      .prepare('SELECT COALESCE(SUM(amount_piasters), 0) as total FROM expenses WHERE shift_id = ?')
      .get(shiftId) as { total: number };
    const expensesPiasters = Number(expRow.total);

    const expectedCashPiasters =
      shift.openingCashPiasters +
      cashSalesPiasters +
      customerCashCollectionsPiasters -
      cashReturnsPiasters -
      expensesPiasters -
      supplierCashPaymentsPiasters -
      usedDeviceCashPurchasesPiasters;

    return {
      shift,
      openingCashPiasters: shift.openingCashPiasters,
      cashSalesPiasters,
      customerCashCollectionsPiasters,
      cashReturnsPiasters,
      expensesPiasters,
      supplierCashPaymentsPiasters,
      usedDeviceCashPurchasesPiasters,
      expectedCashPiasters,
    };
  }

  recordExpense(actor: User, input: { shiftId: number; category: string; amountPiasters: number; reason: string }): Expense {
    if (input.amountPiasters <= 0) throw new Error('قيمة المصروف يجب أن تكون أكبر من صفر');
    if (!input.reason.trim()) throw new Error('يرجى كتابة سبب المصروف');

    const res = this.db
      .prepare('INSERT INTO expenses (shift_id, user_id, category, amount_piasters, reason) VALUES (?, ?, ?, ?, ?)')
      .run(input.shiftId, actor.id, input.category, input.amountPiasters, input.reason.trim());

    this.authRepo.logAudit(actor.id, actor.name, 'shift.expense', 'expense', String(res.lastInsertRowid), {
      category: input.category,
      amountPiasters: input.amountPiasters,
      reason: input.reason,
    });

    return this.listExpenses(input.shiftId)[0];
  }

  listExpenses(shiftId?: number): Expense[] {
    const sql = shiftId
      ? 'SELECT e.*, u.name as user_name FROM expenses e JOIN users u ON u.id = e.user_id WHERE e.shift_id = ? ORDER BY e.id DESC'
      : 'SELECT e.*, u.name as user_name FROM expenses e JOIN users u ON u.id = e.user_id ORDER BY e.id DESC LIMIT 100';
    const rows = (shiftId ? this.db.prepare(sql).all(shiftId) : this.db.prepare(sql).all()) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      shiftId: Number(r.shift_id),
      userId: Number(r.user_id),
      userName: String(r.user_name),
      category: String(r.category),
      amountPiasters: Number(r.amount_piasters),
      reason: String(r.reason),
      createdAt: String(r.created_at),
    }));
  }

  closeShift(
    actor: User,
    input: {
      shiftId: number;
      denominations: Record<string, number>;
      countedCashPiasters: number;
      varianceReason?: string;
      blindCountUsed: boolean;
    }
  ): Shift {
    const summary = this.getShiftDrawerSummary(input.shiftId);
    if (summary.shift.status === 'closed') throw new Error('الوردية مغلقة بالفعل');

    const variance = input.countedCashPiasters - summary.expectedCashPiasters;
    if (variance !== 0 && !input.varianceReason?.trim()) {
      throw new Error('يوجد فرق في الدرج — يجب كتابة سبب الفرق قبل الإغلاق');
    }

    this.db
      .prepare(
        `UPDATE shifts SET
          closed_at = datetime('now', 'localtime'),
          expected_cash_piasters = ?,
          counted_cash_piasters = ?,
          variance_piasters = ?,
          variance_reason = ?,
          denominations_json = ?,
          blind_count_used = ?,
          status = 'closed'
         WHERE id = ?`
      )
      .run(
        summary.expectedCashPiasters,
        input.countedCashPiasters,
        variance,
        input.varianceReason?.trim() || null,
        JSON.stringify(input.denominations),
        input.blindCountUsed ? 1 : 0,
        input.shiftId
      );

    this.authRepo.logAudit(actor.id, actor.name, 'shift.close', 'shift', String(input.shiftId), {
      expectedCashPiasters: summary.expectedCashPiasters,
      countedCashPiasters: input.countedCashPiasters,
      variancePiasters: variance,
      varianceReason: input.varianceReason,
    });

    return this.getShiftById(input.shiftId)!;
  }

  logNoSaleDrawerOpen(actor: User, shiftId: number | null, reason: string): void {
    if (!reason.trim()) throw new Error('يجب تسجيل سبب فتح الدرج بدون عملية بيع');
    this.authRepo.logAudit(actor.id, actor.name, 'drawer.open_no_sale', 'shift', shiftId ? String(shiftId) : null, { reason: reason.trim() });
  }

  getReportsOverview(fromDate: string, toDate: string): ReportsOverview {
    const fromTs = `${fromDate} 00:00:00`;
    const toTs = `${toDate} 23:59:59`;

    // Calculate previous period of equal length
    const d1 = new Date(fromDate);
    const d2 = new Date(toDate);
    const spanMs = Math.max(86400000, d2.getTime() - d1.getTime() + 86400000);
    const prevTo = new Date(d1.getTime() - 86400000).toISOString().slice(0, 10);
    const prevFrom = new Date(d1.getTime() - spanMs).toISOString().slice(0, 10);

    const kpi = this.db
      .prepare(
        `SELECT
          COALESCE(SUM(s.total_piasters), 0) as total_sales,
          COUNT(*) as invoice_count
         FROM sales s
         WHERE s.status IN ('completed', 'partial_return', 'returned')
         AND s.created_at BETWEEN ? AND ?`
      )
      .get(fromTs, toTs) as { total_sales: number; invoice_count: number };

    const prevKpi = this.db
      .prepare(
        `SELECT COALESCE(SUM(s.total_piasters), 0) as total_sales
         FROM sales s
         WHERE s.status IN ('completed', 'partial_return', 'returned')
         AND s.created_at BETWEEN ? AND ?`
      )
      .get(`${prevFrom} 00:00:00`, `${prevTo} 23:59:59`) as { total_sales: number };

    const retRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(total_refund_piasters), 0) as ret_total, COUNT(*) as ret_count
         FROM returns WHERE created_at BETWEEN ? AND ?`
      )
      .get(fromTs, toTs) as { ret_total: number; ret_count: number };

    const lineProfit = this.db
      .prepare(
        `SELECT
          COALESCE(SUM((sl.line_total_piasters * (sl.qty - sl.returned_qty) / sl.qty) - (sl.unit_cost_piasters * (sl.qty - sl.returned_qty))), 0) as gross_profit
         FROM sale_lines sl
         JOIN sales s ON s.id = sl.sale_id
         WHERE s.status IN ('completed', 'partial_return')
         AND s.created_at BETWEEN ? AND ?`
      )
      .get(fromTs, toTs) as { gross_profit: number };

    const invDiscountRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(s.discount_piasters - COALESCE((SELECT SUM(sl.discount_piasters) FROM sale_lines sl WHERE sl.sale_id = s.id), 0)), 0) as inv_disc
         FROM sales s
         WHERE s.status IN ('completed', 'partial_return')
         AND s.created_at BETWEEN ? AND ?`
      )
      .get(fromTs, toTs) as { inv_disc: number };

    const totalSales = Number(kpi.total_sales) - Number(retRow.ret_total);
    const prevSales = Number(prevKpi.total_sales);
    const growthPct = prevSales > 0 ? Math.round(((totalSales - prevSales) / prevSales) * 100) : totalSales > 0 ? 100 : 0;
    const netProfit = Math.round(Number(lineProfit.gross_profit) - Number(invDiscountRow.inv_disc));

    const dailyRows = this.db
      .prepare(
        `SELECT
          substr(s.created_at, 1, 10) as day,
          COALESCE(SUM(s.total_piasters), 0) as total_piasters,
          COALESCE(SUM((SELECT SUM(sl.line_total_piasters - (sl.unit_cost_piasters * sl.qty)) FROM sale_lines sl WHERE sl.sale_id = s.id)), 0) as profit_piasters
         FROM sales s
         WHERE s.status IN ('completed', 'partial_return')
         AND s.created_at BETWEEN ? AND ?
         GROUP BY substr(s.created_at, 1, 10)
         ORDER BY day ASC`
      )
      .all(fromTs, toTs) as Array<Record<string, unknown>>;

    const topRows = this.db
      .prepare(
        `SELECT
          sl.product_id,
          sl.product_name_snapshot as name,
          SUM(sl.qty - sl.returned_qty) as qty_sold,
          SUM(sl.line_total_piasters) as revenue_piasters,
          SUM(sl.line_total_piasters - (sl.unit_cost_piasters * sl.qty)) as profit_piasters
         FROM sale_lines sl
         JOIN sales s ON s.id = sl.sale_id
         WHERE s.status IN ('completed', 'partial_return') AND s.created_at BETWEEN ? AND ?
         GROUP BY sl.product_id, sl.product_name_snapshot
         ORDER BY qty_sold DESC
         LIMIT 8`
      )
      .all(fromTs, toTs) as Array<Record<string, unknown>>;

    const splitRows = this.db
      .prepare(
        `SELECT
          sl.is_used_snapshot as is_used,
          COALESCE(SUM(sl.qty - sl.returned_qty), 0) as units,
          COALESCE(SUM(sl.line_total_piasters), 0) as revenue,
          COALESCE(SUM(sl.line_total_piasters - (sl.unit_cost_piasters * sl.qty)), 0) as profit
         FROM sale_lines sl
         JOIN sales s ON s.id = sl.sale_id
         WHERE s.status IN ('completed', 'partial_return') AND s.created_at BETWEEN ? AND ?
         GROUP BY sl.is_used_snapshot`
      )
      .all(fromTs, toTs) as Array<Record<string, unknown>>;

    const newSplit = splitRows.find((r) => !Boolean(r.is_used));
    const usedSplit = splitRows.find((r) => Boolean(r.is_used));

    const slowRows = this.db
      .prepare(
        `SELECT * FROM (
          SELECT p.id as product_id, p.name,
            COALESCE((SELECT SUM(b.qty) FROM stock_batches b WHERE b.product_id = p.id AND b.qty > 0), 0) as stock_qty,
            p.cost_piasters,
            (SELECT MAX(s.created_at) FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id WHERE sl.product_id = p.id AND s.status = 'completed') as last_sale
          FROM products p
          WHERE p.is_active = 1
        ) sub
        WHERE stock_qty > 0
        ORDER BY CASE WHEN last_sale IS NULL THEN 0 ELSE 1 END, last_sale ASC
        LIMIT 10`
      )
      .all() as Array<Record<string, unknown>>;

    const nowMs = Date.now();
    const slowMovingProducts = slowRows.map((r) => {
      const lastSale = r.last_sale ? String(r.last_sale) : null;
      const daysSince = lastSale ? Math.floor((nowMs - new Date(lastSale).getTime()) / 86400000) : null;
      const qty = Number(r.stock_qty);
      return {
        productId: Number(r.product_id),
        name: String(r.name),
        stockQty: qty,
        costValuePiasters: qty * Number(r.cost_piasters),
        daysSinceLastSale: daysSince,
      };
    });

    const cashierRows = this.db
      .prepare(
        `SELECT u.id as user_id, u.name as user_name,
          COUNT(s.id) as invoice_count,
          COALESCE(SUM(s.total_piasters), 0) as total_sales_piasters,
          COALESCE(SUM(s.discount_piasters), 0) as discount_total_piasters,
          (SELECT COUNT(*) FROM returns r WHERE r.user_id = u.id AND r.created_at BETWEEN ? AND ?) as return_count
         FROM users u
         LEFT JOIN sales s ON s.user_id = u.id AND s.status IN ('completed', 'partial_return') AND s.created_at BETWEEN ? AND ?
         WHERE u.is_active = 1
         GROUP BY u.id
         ORDER BY total_sales_piasters DESC`
      )
      .all(fromTs, toTs, fromTs, toTs) as Array<Record<string, unknown>>;

    return {
      fromDate,
      toDate,
      totalSalesPiasters: Math.max(0, totalSales),
      previousSalesPiasters: prevSales,
      salesGrowthPercent: growthPct,
      netProfitPiasters: netProfit,
      invoiceCount: Number(kpi.invoice_count),
      averageInvoicePiasters: kpi.invoice_count > 0 ? Math.round(Number(kpi.total_sales) / Number(kpi.invoice_count)) : 0,
      totalReturnsPiasters: Number(retRow.ret_total),
      returnCount: Number(retRow.ret_count),
      dailySeries: dailyRows.map((d) => ({
        date: String(d.day),
        label: String(d.day).slice(5),
        totalPiasters: Number(d.total_piasters),
        profitPiasters: Number(d.profit_piasters),
      })),
      topProducts: topRows.map((t) => ({
        productId: Number(t.product_id),
        name: String(t.name),
        qtySold: Number(t.qty_sold),
        revenuePiasters: Number(t.revenue_piasters),
        profitPiasters: Number(t.profit_piasters),
      })),
      usedVsNew: {
        newRevenuePiasters: Number(newSplit?.revenue ?? 0),
        newProfitPiasters: Number(newSplit?.profit ?? 0),
        newUnitsSold: Number(newSplit?.units ?? 0),
        usedRevenuePiasters: Number(usedSplit?.revenue ?? 0),
        usedProfitPiasters: Number(usedSplit?.profit ?? 0),
        usedUnitsSold: Number(usedSplit?.units ?? 0),
      },
      slowMovingProducts,
      cashierPerformance: cashierRows.map((c) => ({
        userId: Number(c.user_id),
        userName: String(c.user_name),
        invoiceCount: Number(c.invoice_count),
        totalSalesPiasters: Number(c.total_sales_piasters),
        discountTotalPiasters: Number(c.discount_total_piasters),
        returnCount: Number(c.return_count),
      })),
    };
  }

  getSettings(): AppSettings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
    const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    for (const row of rows) {
      try {
        merged[row.key] = JSON.parse(row.value);
      } catch {
        merged[row.key] = row.value;
      }
    }
    return merged as unknown as AppSettings;
  }

  updateSettings(actor: User, patch: Partial<AppSettings>): AppSettings {
    if (actor.role !== 'manager') throw new Error('تعديل الإعدادات متاح للمدير فقط');
    const stmt = this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    this.db.transaction(() => {
      for (const [k, v] of Object.entries(patch)) {
        if (v !== undefined) {
          stmt.run(k, JSON.stringify(v));
        }
      }
      this.authRepo.logAudit(actor.id, actor.name, 'settings.update', 'settings', null, { keys: Object.keys(patch) });
    })();
    return this.getSettings();
  }

  private mapShift(r: Record<string, unknown>): Shift {
    return {
      id: Number(r.id),
      userId: Number(r.user_id),
      userName: String(r.user_name),
      openedAt: String(r.opened_at),
      closedAt: r.closed_at ? String(r.closed_at) : null,
      openingCashPiasters: Number(r.opening_cash_piasters),
      expectedCashPiasters: r.expected_cash_piasters !== null ? Number(r.expected_cash_piasters) : null,
      countedCashPiasters: r.counted_cash_piasters !== null ? Number(r.counted_cash_piasters) : null,
      variancePiasters: r.variance_piasters !== null ? Number(r.variance_piasters) : null,
      varianceReason: r.variance_reason ? String(r.variance_reason) : null,
      denominationsJson: r.denominations_json ? String(r.denominations_json) : null,
      blindCountUsed: Boolean(r.blind_count_used),
      status: r.status as Shift['status'],
    };
  }
}
