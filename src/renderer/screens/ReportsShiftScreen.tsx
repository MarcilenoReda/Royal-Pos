import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Download,
  EyeOff,
  FileText,
  Lock,
  Printer,
  Wallet,
} from 'lucide-react';
import { EGP_DENOMINATIONS, EXPENSE_CATEGORIES } from '../../shared/constants';
import { formatEgp, toPiasters } from '../../shared/currency';
import { hasPermission } from '../../shared/permissions';
import type { AppSettings, Expense, ReportsOverview, Shift, ShiftDrawerSummary, User } from '../../shared/types';
import { buildShiftClosingReceiptHtml } from '../utils/receiptHtml';

interface ReportsShiftScreenProps {
  user: User;
  shift: Shift | null;
  settings: AppSettings;
  onShiftClosed: () => void;
}

type SubTab = 'reports' | 'expenses' | 'close_shift';

export const ReportsShiftScreen: React.FC<ReportsShiftScreenProps> = ({
  user,
  shift,
  settings,
  onShiftClosed,
}) => {
  const canViewReports = hasPermission(user.role, 'finance.view_profit');
  const [subTab, setSubTab] = useState<SubTab>(canViewReports ? 'reports' : 'close_shift');

  // Reports State
  const todayStr = new Date().toISOString().slice(0, 10);
  const [periodPreset, setPeriodPreset] = useState<'today' | 'week' | 'month' | 'custom'>('week');
  const [fromDate, setFromDate] = useState(() => new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10));
  const [toDate, setToDate] = useState(todayStr);
  const [overview, setOverview] = useState<ReportsOverview | null>(null);

  // Expenses State
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [expCategory, setExpCategory] = useState<string>(EXPENSE_CATEGORIES[0]);
  const [expAmountEgp, setExpAmountEgp] = useState('');
  const [expReason, setExpReason] = useState('');

  // Shift Closing State
  const [drawerSummary, setDrawerSummary] = useState<ShiftDrawerSummary | null>(null);
  const [closedShifts, setClosedShifts] = useState<Shift[]>([]);
  const [denominations, setDenominations] = useState<Record<string, number>>({
    '200': 0,
    '100': 0,
    '50': 0,
    '20': 0,
    '10': 0,
    '5': 0,
    '1': 0,
  });
  const [blindRevealed, setBlindRevealed] = useState(false);
  const [varianceReason, setVarianceReason] = useState('');
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const flash = (type: 'ok' | 'err', text: string) => {
    setNotice({ type, text });
    setTimeout(() => setNotice(null), 5000);
  };

  const applyPreset = (preset: 'today' | 'week' | 'month' | 'custom') => {
    setPeriodPreset(preset);
    const now = new Date();
    const end = now.toISOString().slice(0, 10);
    if (preset === 'today') {
      setFromDate(end);
      setToDate(end);
    } else if (preset === 'week') {
      setFromDate(new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10));
      setToDate(end);
    } else if (preset === 'month') {
      setFromDate(new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10));
      setToDate(end);
    }
  };

  const loadData = useCallback(async () => {
    if (canViewReports) {
      const ov = await window.royalApi.reports.getOverview(fromDate, toDate);
      setOverview(ov);
    }
    if (shift) {
      const [sum, expList] = await Promise.all([
        window.royalApi.shifts.getDrawerSummary(shift.id),
        window.royalApi.shifts.listExpenses(shift.id),
      ]);
      setDrawerSummary(sum);
      setExpenses(expList);
    } else {
      setDrawerSummary(null);
      setExpenses(await window.royalApi.shifts.listExpenses());
    }
    setClosedShifts(await window.royalApi.shifts.listClosed(20));
  }, [canViewReports, fromDate, toDate, shift]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const countedCashPiasters = useMemo(() => {
    let totalEgp = 0;
    for (const d of EGP_DENOMINATIONS) {
      totalEgp += d * (denominations[String(d)] || 0);
    }
    return toPiasters(totalEgp);
  }, [denominations]);

  const expectedCash = drawerSummary?.expectedCashPiasters ?? 0;
  const variancePiasters = countedCashPiasters - expectedCash;
  const blindActive = settings.blindShiftCount && !blindRevealed && user.role !== 'manager';

  const handleCloseShift = async () => {
    if (!shift || !drawerSummary) return;
    if (blindActive) {
      setBlindRevealed(true);
      return;
    }
    if (variancePiasters !== 0 && !varianceReason.trim()) {
      flash('err', 'يوجد فرق في الدرج — يجب كتابة سبب الفرق قبل إغلاق الوردية');
      return;
    }
    try {
      const closed = await window.royalApi.shifts.close({
        shiftId: shift.id,
        denominations,
        countedCashPiasters,
        varianceReason: varianceReason.trim() || undefined,
        blindCountUsed: settings.blindShiftCount,
      });
      const html = buildShiftClosingReceiptHtml({ ...drawerSummary, shift: closed }, settings);
      await window.royalApi.hardware.printHtml(html, {
        printerName: settings.printerName || undefined,
        widthMm: settings.receiptWidth === '58mm' ? 58 : 80,
        silent: Boolean(settings.printerName),
      });
      flash('ok', `تم إغلاق الوردية #${closed.id} وأخذ نسخة احتياطية تلقائية`);
      onShiftClosed();
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'تعذر إغلاق الوردية');
    }
  };

  const handleExportExcel = async () => {
    if (!overview) return;
    const res = await window.royalApi.reports.exportExcel(`RoyalSystem_Report_${fromDate}_${toDate}`, [
      {
        name: 'الملخص',
        rows: [
          {
            'من تاريخ': overview.fromDate,
            'إلى تاريخ': overview.toDate,
            'إجمالي المبيعات (ج.م)': overview.totalSalesPiasters / 100,
            'صافي الربح (ج.م)': overview.netProfitPiasters / 100,
            'عدد الفواتير': overview.invoiceCount,
            'المرتجعات (ج.م)': overview.totalReturnsPiasters / 100,
          },
        ],
      },
      {
        name: 'الأكثر مبيعاً',
        rows: overview.topProducts.map((p) => ({
          الصنف: p.name,
          'الكمية المباعة': p.qtySold,
          'الإيراد (ج.م)': p.revenuePiasters / 100,
          'الربح (ج.م)': p.profitPiasters / 100,
        })),
      },
      {
        name: 'أداء الكاشير',
        rows: overview.cashierPerformance.map((c) => ({
          الموظف: c.userName,
          'عدد الفواتير': c.invoiceCount,
          'المبيعات (ج.م)': c.totalSalesPiasters / 100,
          'الخصومات (ج.م)': c.discountTotalPiasters / 100,
        })),
      },
    ]);
    if (res.saved) flash('ok', `تم تصدير التقرير إلى: ${res.filePath}`);
  };

  const handleExportPdf = async () => {
    if (!overview) return;
    const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8" /><style>body{font-family:"Mada",sans-serif;padding:24px;color:#111;}table{width:100%;border-collapse:collapse;margin-top:14px;}th,td{border:1px solid #ccc;padding:8px;text-align:right;font-size:13px;}th{background:#f5efe4;}</style></head><body>
      <h1>تقرير مبيعات وأرباح ${settings.shopName}</h1>
      <p>الفترة من ${overview.fromDate} إلى ${overview.toDate}</p>
      <table>
        <tr><th>إجمالي المبيعات</th><td>${formatEgp(overview.totalSalesPiasters)}</td><th>صافي الربح</th><td>${formatEgp(overview.netProfitPiasters)}</td></tr>
        <tr><th>عدد الفواتير</th><td>${overview.invoiceCount}</td><th>المرتجعات</th><td>${formatEgp(overview.totalReturnsPiasters)}</td></tr>
        <tr><th>مبيعات الجديد</th><td>${formatEgp(overview.usedVsNew.newRevenuePiasters)} (ربح: ${formatEgp(overview.usedVsNew.newProfitPiasters)})</td><th>مبيعات المستعمل</th><td>${formatEgp(overview.usedVsNew.usedRevenuePiasters)} (ربح: ${formatEgp(overview.usedVsNew.usedProfitPiasters)})</td></tr>
      </table>
      <h3>الأصناف الأكثر مبيعاً</h3>
      <table><thead><tr><th>الصنف</th><th>الكمية</th><th>الإيراد</th><th>الربح</th></tr></thead><tbody>
        ${overview.topProducts.map((p) => `<tr><td>${p.name}</td><td>${p.qtySold}</td><td>${formatEgp(p.revenuePiasters)}</td><td>${formatEgp(p.profitPiasters)}</td></tr>`).join('')}
      </tbody></table>
    </body></html>`;
    const res = await window.royalApi.reports.exportPdf(`RoyalSystem_Report_${fromDate}_${toDate}`, html);
    if (res.saved) flash('ok', `تم تصدير ملف PDF إلى: ${res.filePath}`);
  };

  const maxDailyVal = Math.max(1, ...(overview?.dailySeries.map((d) => d.totalPiasters) ?? [1]));
  const maxTopQty = Math.max(1, ...(overview?.topProducts.map((t) => t.qtySold) ?? [1]));

  return (
    <div className="h-full flex flex-col gap-4 min-h-0">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex gap-2">
          {canViewReports && (
            <button
              onClick={() => setSubTab('reports')}
              className={`px-4 min-h-[48px] rounded-xl text-sm font-bold flex items-center gap-2 cursor-pointer ${
                subTab === 'reports' ? 'bg-[#C9A66B] text-[#0E0D0C]' : 'brushed-btn text-[#EFE7DA]'
              }`}
            >
              <BarChart3 className="w-4 h-4" />
              <span>لوحة التقارير</span>
            </button>
          )}
          <button
            onClick={() => setSubTab('expenses')}
            className={`px-4 min-h-[48px] rounded-xl text-sm font-bold flex items-center gap-2 cursor-pointer ${
              subTab === 'expenses' ? 'bg-[#C9A66B] text-[#0E0D0C]' : 'brushed-btn text-[#EFE7DA]'
            }`}
          >
            <Wallet className="w-4 h-4" />
            <span>المصروفات</span>
          </button>
          <button
            onClick={() => setSubTab('close_shift')}
            className={`px-4 min-h-[48px] rounded-xl text-sm font-bold flex items-center gap-2 cursor-pointer ${
              subTab === 'close_shift' ? 'bg-[#C9A66B] text-[#0E0D0C]' : 'brushed-btn text-[#EFE7DA]'
            }`}
          >
            <Lock className="w-4 h-4" />
            <span>إغلاق الوردية</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`px-4 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-2 shrink-0 ${
            notice.type === 'ok' ? 'bg-[#6FBF92]/20 text-[#6FBF92]' : 'bg-[#C8645A]/20 text-[#C8645A]'
          }`}
        >
          {notice.type === 'ok' ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* TAB 1: REPORTS */}
      {subTab === 'reports' && canViewReports && overview && (
        <div className="flex-1 min-h-0 overflow-y-auto space-y-4">
          {/* Date Controls & Export */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ['today', 'اليوم'],
                  ['week', 'الأسبوع'],
                  ['month', 'الشهر'],
                  ['custom', 'فترة مخصصة'],
                ] as const
              ).map(([id, lbl]) => (
                <button
                  key={id}
                  onClick={() => applyPreset(id)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                    periodPreset === id ? 'bg-[#C9A66B] text-[#0E0D0C]' : 'brushed-btn text-[#EFE7DA]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
              {periodPreset === 'custom' && (
                <div className="flex items-center gap-2 text-xs">
                  <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="bg-[#1F1C18] border border-white/15 rounded-lg px-2 py-1.5" />
                  <span>إلى</span>
                  <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="bg-[#1F1C18] border border-white/15 rounded-lg px-2 py-1.5" />
                </div>
              )}
            </div>

            <div className="flex gap-2">
              <button onClick={() => void handleExportExcel()} className="brushed-btn px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                <Download className="w-4 h-4 text-[#6FBF92]" />
                <span>تصدير Excel</span>
              </button>
              <button onClick={() => void handleExportPdf()} className="brushed-btn px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                <FileText className="w-4 h-4 text-[#C9A66B]" />
                <span>تصدير PDF</span>
              </button>
            </div>
          </div>

          {/* KPI Summary */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="leather-card rounded-2xl p-4">
              <div className="text-xs text-[#EFE7DA]/60">صافي المبيعات</div>
              <div className="text-3xl font-black text-[#EFE7DA] mt-1">{formatEgp(overview.totalSalesPiasters)}</div>
              <div className={`text-xs mt-1 ${overview.salesGrowthPercent >= 0 ? 'text-[#6FBF92]' : 'text-[#C8645A]'}`}>
                {overview.salesGrowthPercent >= 0 ? `+${overview.salesGrowthPercent}%` : `${overview.salesGrowthPercent}%`} عن الفترة السابقة
              </div>
            </div>
            <div className="leather-card rounded-2xl p-4">
              <div className="text-xs text-[#EFE7DA]/60">صافي الربح الحقيقي</div>
              <div className="text-3xl font-black text-[#6FBF92] mt-1">{formatEgp(overview.netProfitPiasters)}</div>
              <div className="text-xs text-[#EFE7DA]/50 mt-1">بعد الخصومات والتكلفة</div>
            </div>
            <div className="leather-card rounded-2xl p-4">
              <div className="text-xs text-[#EFE7DA]/60">عدد الفواتير</div>
              <div className="text-3xl font-black text-[#C9A66B] mt-1">{overview.invoiceCount}</div>
              <div className="text-xs text-[#EFE7DA]/55 mt-1">متوسط: {formatEgp(overview.averageInvoicePiasters)}</div>
            </div>
            <div className="leather-card rounded-2xl p-4">
              <div className="text-xs text-[#EFE7DA]/60">المرتجعات</div>
              <div className="text-3xl font-black text-[#C8645A] mt-1">{formatEgp(overview.totalReturnsPiasters)}</div>
              <div className="text-xs text-[#EFE7DA]/55 mt-1">{overview.returnCount} عمليات</div>
            </div>
          </div>

          {/* Charts: Daily Trend & Top Products */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 leather-card rounded-2xl p-5">
              <h3 className="font-bold text-sm text-[#C9A66B] mb-4">اتجاه المبيعات اليومي</h3>
              {overview.dailySeries.length === 0 ? (
                <div className="py-16 text-center text-xs text-[#EFE7DA]/40">لا توجد مبيعات في هذه الفترة</div>
              ) : (
                <div className="h-56 flex items-end justify-around gap-3 pt-6">
                  {overview.dailySeries.map((d) => {
                    const heightPct = Math.max(8, Math.round((d.totalPiasters / maxDailyVal) * 100));
                    return (
                      <div key={d.date} className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end">
                        <span className="text-[11px] font-bold text-[#C9A66B]">{formatEgp(d.totalPiasters, false)}</span>
                        <div
                          style={{ height: `${heightPct}%` }}
                          className="w-full max-w-[48px] rounded-t-xl bg-gradient-to-t from-[#8A5A36] via-[#C9A66B] to-[#E5C994] transition-all"
                        />
                        <span className="text-[11px] text-[#EFE7DA]/70">{d.label}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="lg:col-span-5 leather-card rounded-2xl p-5">
              <h3 className="font-bold text-sm text-[#C9A66B] mb-4">الأكثر مبيعاً</h3>
              <div className="space-y-3">
                {overview.topProducts.map((tp) => {
                  const pct = Math.round((tp.qtySold / maxTopQty) * 100);
                  return (
                    <div key={tp.productId} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold">{tp.name}</span>
                        <span className="text-[#C9A66B] font-bold">{tp.qtySold} قطعة</span>
                      </div>
                      <div className="h-2 rounded-full bg-[#141210] overflow-hidden">
                        <div style={{ width: `${pct}%` }} className="h-full rounded-full bg-gradient-to-l from-[#E0A55A] to-[#8A5A36]" />
                      </div>
                    </div>
                  );
                })}
                {overview.topProducts.length === 0 && (
                  <p className="text-xs text-[#EFE7DA]/40 text-center py-8">لا توجد بيانات</p>
                )}
              </div>
            </div>
          </div>

          {/* Used vs New Profit (U-09) + Cashier Performance + Slow Moving */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="leather-card rounded-2xl p-4 space-y-3">
              <h3 className="font-bold text-sm text-[#C9A66B]">أرباح الجديد مقابل المستعمل</h3>
              <div className="bg-[#141210] rounded-xl p-3 flex justify-between text-xs">
                <div>
                  <div className="font-bold">الأجهزة والمنتجات الجديدة</div>
                  <div className="text-[#EFE7DA]/55">{overview.usedVsNew.newUnitsSold} وحدة</div>
                </div>
                <div className="text-left">
                  <div className="font-bold">{formatEgp(overview.usedVsNew.newRevenuePiasters)}</div>
                  <div className="text-[#6FBF92]">ربح: {formatEgp(overview.usedVsNew.newProfitPiasters)}</div>
                </div>
              </div>
              <div className="bg-[#141210] rounded-xl p-3 flex justify-between text-xs">
                <div>
                  <div className="font-bold text-[#E0A55A]">الأجهزة المستعملة</div>
                  <div className="text-[#EFE7DA]/55">{overview.usedVsNew.usedUnitsSold} وحدة</div>
                </div>
                <div className="text-left">
                  <div className="font-bold">{formatEgp(overview.usedVsNew.usedRevenuePiasters)}</div>
                  <div className="text-[#6FBF92]">ربح: {formatEgp(overview.usedVsNew.usedProfitPiasters)}</div>
                </div>
              </div>
            </div>

            <div className="leather-card rounded-2xl p-4 space-y-2">
              <h3 className="font-bold text-sm text-[#C9A66B]">أداء الموظفين</h3>
              {overview.cashierPerformance.map((c) => (
                <div key={c.userId} className="bg-[#141210] rounded-xl p-2.5 flex justify-between text-xs">
                  <div>
                    <div className="font-bold">{c.userName}</div>
                    <div className="text-[#EFE7DA]/55">{c.invoiceCount} فاتورة · {c.returnCount} مرتجع</div>
                  </div>
                  <span className="font-bold text-[#C9A66B]">{formatEgp(c.totalSalesPiasters)}</span>
                </div>
              ))}
            </div>

            <div className="leather-card rounded-2xl p-4 space-y-2">
              <h3 className="font-bold text-sm text-[#C9A66B]">أصناف بطيئة الحركة (راكد)</h3>
              <div className="max-h-48 overflow-y-auto space-y-2">
                {overview.slowMovingProducts.map((sm) => (
                  <div key={sm.productId} className="bg-[#141210] rounded-xl p-2.5 flex justify-between text-xs">
                    <div>
                      <div className="font-semibold">{sm.name}</div>
                      <div className="text-[#EFE7DA]/55">متاح: {sm.stockQty} · {sm.daysSinceLastSale === null ? 'لم يُبع بعد' : `آخر بيع منذ ${sm.daysSinceLastSale} يوم`}</div>
                    </div>
                    <span className="text-[#E0A55A] font-bold">{formatEgp(sm.costValuePiasters)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: EXPENSES */}
      {subTab === 'expenses' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 leather-card rounded-2xl p-5 space-y-3">
            <h3 className="font-bold text-base text-[#C9A66B]">تسجيل مصروف من الدرج</h3>
            {!shift ? (
              <p className="text-xs text-[#C8645A]">يجب فتح وردية لتسجيل المصروفات.</p>
            ) : (
              <>
                <select value={expCategory} onChange={(e) => setExpCategory(e.target.value)} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm">
                  {EXPENSE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <input
                  type="number"
                  value={expAmountEgp}
                  onChange={(e) => setExpAmountEgp(e.target.value)}
                  placeholder="المبلغ (ج.م)"
                  className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm"
                />
                <input
                  value={expReason}
                  onChange={(e) => setExpReason(e.target.value)}
                  placeholder="السبب والتفاصيل *"
                  className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm"
                />
                <button
                  onClick={async () => {
                    try {
                      await window.royalApi.shifts.recordExpense({
                        shiftId: shift.id,
                        category: expCategory,
                        amountPiasters: toPiasters(expAmountEgp || '0'),
                        reason: expReason,
                      });
                      setExpAmountEgp('');
                      setExpReason('');
                      flash('ok', 'تم تسجيل المصروف وخصمه من متوقع الدرج');
                      void loadData();
                    } catch (err) {
                      flash('err', err instanceof Error ? err.message : 'تعذر التسجيل');
                    }
                  }}
                  className="gold-cta w-full rounded-xl text-sm cursor-pointer"
                >
                  حفظ المصروف
                </button>
              </>
            )}
          </div>
          <div className="lg:col-span-7 leather-card rounded-2xl p-5 space-y-2 overflow-y-auto max-h-[540px]">
            <h3 className="font-bold text-base text-[#C9A66B]">سجل المصروفات</h3>
            {expenses.map((ex) => (
              <div key={ex.id} className="bg-[#141210] rounded-xl p-3 flex justify-between items-center text-sm">
                <div>
                  <div className="font-bold">{ex.category} — {ex.reason}</div>
                  <div className="text-xs text-[#EFE7DA]/55">{ex.createdAt} · {ex.userName}</div>
                </div>
                <span className="font-black text-[#C8645A]">-{formatEgp(ex.amountPiasters)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: SHIFT CLOSING */}
      {subTab === 'close_shift' && (
        <div className="flex-1 min-h-0 overflow-y-auto space-y-4">
          {shift && drawerSummary ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Expected Cash Breakdown */}
              <div className="lg:col-span-5 leather-card rounded-2xl p-5 flex flex-col justify-between">
                <div>
                  <h3 className="font-bold text-base text-[#C9A66B] mb-4">المتوقع في الدرج · الوردية #{shift.id}</h3>
                  {blindActive ? (
                    <div className="py-16 text-center space-y-3">
                      <EyeOff className="w-10 h-10 text-[#C9A66B] mx-auto" />
                      <p className="text-sm text-[#EFE7DA]/80">وضع العدّ الأعمى مفعّل</p>
                      <p className="text-xs text-[#EFE7DA]/55">أدخل عدّ الفئات النقدية أولاً لإظهار الرصيد المتوقع.</p>
                    </div>
                  ) : (
                    <div className="space-y-2.5 text-sm">
                      <div className="flex justify-between"><span>رصيد بداية الوردية</span><span className="font-bold">{formatEgp(drawerSummary.openingCashPiasters)}</span></div>
                      <div className="flex justify-between"><span>مبيعات نقدية</span><span className="font-bold text-[#6FBF92]">+{formatEgp(drawerSummary.cashSalesPiasters)}</span></div>
                      <div className="flex justify-between"><span>تحصيل من العملاء</span><span className="font-bold text-[#6FBF92]">+{formatEgp(drawerSummary.customerCashCollectionsPiasters)}</span></div>
                      <div className="flex justify-between"><span>مرتجعات نقدية</span><span className="font-bold text-[#C8645A]">-{formatEgp(drawerSummary.cashReturnsPiasters)}</span></div>
                      <div className="flex justify-between"><span>مصروفات</span><span className="font-bold text-[#C8645A]">-{formatEgp(drawerSummary.expensesPiasters)}</span></div>
                      <div className="flex justify-between"><span>مدفوعات لموردين</span><span className="font-bold text-[#C8645A]">-{formatEgp(drawerSummary.supplierCashPaymentsPiasters)}</span></div>
                      <div className="flex justify-between"><span>شراء أجهزة مستعملة</span><span className="font-bold text-[#C8645A]">-{formatEgp(drawerSummary.usedDeviceCashPurchasesPiasters)}</span></div>
                    </div>
                  )}
                </div>

                {!blindActive && (
                  <div className="stitch-divider pt-4 mt-4 flex justify-between items-baseline">
                    <span className="font-bold">الرصيد المتوقع</span>
                    <span className="text-3xl font-black text-[#C9A66B]">{formatEgp(expectedCash)}</span>
                  </div>
                )}
              </div>

              {/* Actual Denomination Count */}
              <div className="lg:col-span-7 leather-card rounded-2xl p-5 space-y-4">
                <h3 className="font-bold text-base text-[#C9A66B]">العدّ الفعلي بالفئات</h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {EGP_DENOMINATIONS.map((d) => {
                    const count = denominations[String(d)] || 0;
                    return (
                      <div key={d} className="bg-[#141210] border border-white/10 rounded-xl p-2.5">
                        <div className="text-xs text-[#C9A66B] font-bold mb-1">{d} ج.م</div>
                        <input
                          type="number"
                          min={0}
                          value={count}
                          onChange={(e) =>
                            setDenominations((prev) => ({ ...prev, [String(d)]: Math.max(0, Number(e.target.value)) }))
                          }
                          className="w-full bg-[#0E0D0C] border border-white/15 rounded-lg px-2 py-1.5 text-center font-bold"
                        />
                        <div className="text-[11px] text-[#EFE7DA]/55 mt-1 text-center">
                          = {(d * count).toLocaleString('en-US')} ج.م
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-[#141210] rounded-xl p-3 flex justify-between items-center">
                    <span className="text-xs text-[#EFE7DA]/70">المعدود الفعلي</span>
                    <span className="text-xl font-black">{formatEgp(countedCashPiasters)}</span>
                  </div>
                  {!blindActive && (
                    <div
                      className={`rounded-xl p-3 flex justify-between items-center border ${
                        variancePiasters === 0
                          ? 'bg-[#6FBF92]/15 border-[#6FBF92]/45 text-[#6FBF92]'
                          : variancePiasters > 0
                            ? 'bg-[#E0A55A]/15 border-[#E0A55A]/45 text-[#E0A55A]'
                            : 'bg-[#C8645A]/15 border-[#C8645A]/45 text-[#C8645A]'
                      }`}
                    >
                      <span className="text-xs font-bold">
                        {variancePiasters === 0 ? 'متطابق' : variancePiasters < 0 ? 'الفرق (عجز)' : 'الفرق (زيادة)'}
                      </span>
                      <span className="text-xl font-black">{formatEgp(variancePiasters)}</span>
                    </div>
                  )}
                </div>

                {!blindActive && variancePiasters !== 0 && (
                  <input
                    value={varianceReason}
                    onChange={(e) => setVarianceReason(e.target.value)}
                    placeholder="سبب الفرق (إلزامي عند وجود عجز أو زيادة)..."
                    className="w-full bg-[#0E0D0C] border border-[#C8645A]/50 rounded-xl px-4 py-3 text-sm"
                  />
                )}

                <button onClick={() => void handleCloseShift()} className="gold-cta w-full rounded-xl text-base flex items-center justify-center gap-2 cursor-pointer">
                  <Printer className="w-5 h-5" />
                  <span>{blindActive ? 'إظهار المتوقع ومطابقة العدّ' : 'إغلاق الوردية وطباعة التقرير'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="leather-card rounded-2xl p-6 text-center text-sm text-[#EFE7DA]/60">
              لا توجد وردية مفتوحة حالياً.
            </div>
          )}

          {/* Closed Shifts History */}
          <div className="leather-card rounded-2xl p-4">
            <h3 className="font-bold text-sm text-[#C9A66B] mb-2">الورديات المغلقة السابقة</h3>
            <div className="space-y-2">
              {closedShifts.map((cs) => (
                <div key={cs.id} className="bg-[#141210] rounded-xl p-3 flex flex-wrap justify-between items-center text-xs">
                  <div>
                    <span className="font-bold">وردية #{cs.id} · {cs.userName}</span>
                    <span className="mr-2 text-[#EFE7DA]/55">{cs.openedAt} ← {cs.closedAt}</span>
                  </div>
                  <div className="flex gap-4">
                    <span>المتوقع: {formatEgp(cs.expectedCashPiasters ?? 0)}</span>
                    <span>الفعلي: {formatEgp(cs.countedCashPiasters ?? 0)}</span>
                    <span className={(cs.variancePiasters ?? 0) === 0 ? 'text-[#6FBF92]' : 'text-[#C8645A]'}>
                      الفرق: {formatEgp(cs.variancePiasters ?? 0)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
