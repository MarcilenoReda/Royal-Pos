import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Ban, CheckCircle2, Printer, RotateCcw, Search } from 'lucide-react';
import { PAYMENT_METHOD_LABELS, RETURN_REASONS } from '../../shared/constants';
import { formatEgp } from '../../shared/currency';
import type { AppSettings, PaymentMethod, ReturnRecord, Sale, User } from '../../shared/types';
import { ManagerPinModal } from '../components/ManagerPinModal';
import { buildSaleReceiptHtml } from '../utils/receiptHtml';

interface ReturnsScreenProps {
  user: User;
  settings: AppSettings;
}

export const ReturnsScreen: React.FC<ReturnsScreenProps> = ({ user, settings }) => {
  const [invoiceQuery, setInvoiceQuery] = useState('');
  const [recentSales, setRecentSales] = useState<Sale[]>([]);
  const [recentReturns, setRecentReturns] = useState<ReturnRecord[]>([]);
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);

  const [returnQtyMap, setReturnQtyMap] = useState<Record<number, number>>({});
  const [dispositionMap, setDispositionMap] = useState<Record<number, 'restock' | 'damaged'>>({});
  const [reason, setReason] = useState<string>(RETURN_REASONS[0]);
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('cash');
  const [managerPinModalOpen, setManagerPinModalOpen] = useState(false);

  const [voidReason, setVoidReason] = useState('');
  const [voidModalOpen, setVoidModalOpen] = useState(false);

  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const flash = (type: 'ok' | 'err', text: string) => {
    setNotice({ type, text });
    setTimeout(() => setNotice(null), 4500);
  };

  const loadHistory = useCallback(async () => {
    const [sales, rets] = await Promise.all([
      window.royalApi.sales.list({ limit: 30 }),
      window.royalApi.returns.list(30),
    ]);
    setRecentSales(sales);
    setRecentReturns(rets);
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoiceQuery.trim()) return;
    const found = await window.royalApi.sales.getByInvoiceNumber(invoiceQuery.trim());
    if (!found) {
      flash('err', `لم يتم العثور على الفاتورة "${invoiceQuery}"`);
    } else {
      selectSaleForAction(found);
    }
  };

  const selectSaleForAction = (s: Sale) => {
    setSelectedSale(s);
    const qMap: Record<number, number> = {};
    const dMap: Record<number, 'restock' | 'damaged'> = {};
    for (const l of s.lines) {
      qMap[l.id] = 0;
      dMap[l.id] = 'restock';
    }
    setReturnQtyMap(qMap);
    setDispositionMap(dMap);
  };

  const submitReturn = async (managerPin?: string) => {
    if (!selectedSale) return;
    const lines = Object.entries(returnQtyMap)
      .filter(([, qty]) => qty > 0)
      .map(([lineId, qty]) => ({
        saleLineId: Number(lineId),
        qty,
        disposition: dispositionMap[Number(lineId)] ?? 'restock',
      }));
    if (lines.length === 0) {
      flash('err', 'حدد كمية صنف واحد على الأقل للإرجاع');
      return;
    }

    try {
      const created = await window.royalApi.returns.create({
        originalSaleId: selectedSale.id,
        lines,
        reason,
        refundMethod,
        managerPin,
      });
      setManagerPinModalOpen(false);
      flash('ok', `تم تسجيل المرتجع ${created.returnNumber} بمبلغ ${formatEgp(created.totalRefundPiasters)}`);
      const refreshed = await window.royalApi.sales.getById(selectedSale.id);
      if (refreshed) selectSaleForAction(refreshed);
      void loadHistory();
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'تعذر تسجيل المرتجع');
    }
  };

  const handleReprintCopy = async (sale: Sale) => {
    const html = buildSaleReceiptHtml(sale, settings, { isCopy: true });
    await window.royalApi.hardware.printHtml(html, {
      printerName: settings.printerName || undefined,
      widthMm: settings.receiptWidth === '58mm' ? 58 : 80,
      silent: Boolean(settings.printerName),
    });
    flash('ok', `تم إرسال نسخة من الفاتورة ${sale.invoiceNumber} للطباعة`);
  };

  return (
    <div className="h-full grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-0">
      {/* Right 7 cols: Lookup + Active Invoice Return/Reprint */}
      <div className="lg:col-span-7 flex flex-col gap-3 min-h-0">
        {notice && (
          <div
            className={`px-4 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-2 ${
              notice.type === 'ok' ? 'bg-[#6FBF92]/20 text-[#6FBF92]' : 'bg-[#C8645A]/20 text-[#C8645A]'
            }`}
          >
            {notice.type === 'ok' ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
            <span>{notice.text}</span>
          </div>
        )}

        <form onSubmit={handleLookup} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#C9A66B] absolute right-3.5 top-1/2 -translate-y-1/2" />
            <input
              autoFocus
              value={invoiceQuery}
              onChange={(e) => setInvoiceQuery(e.target.value)}
              placeholder="امسح باركود الإيصال أو اكتب رقم الفاتورة (مثل RS-001001)..."
              className="w-full h-12 bg-[#1F1C18] border border-[#C9A66B]/30 rounded-xl pr-10 pl-4 text-sm"
            />
          </div>
          <button type="submit" className="gold-cta px-6 rounded-xl text-sm cursor-pointer">
            بحث
          </button>
        </form>

        {selectedSale ? (
          <div className="flex-1 min-h-0 leather-card rounded-2xl p-5 flex flex-col gap-4 overflow-auto">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#C9A66B]/20">
              <div>
                <h3 className="text-lg font-bold text-[#C9A66B]">
                  فاتورة {selectedSale.invoiceNumber}
                  <span className="mr-2 text-xs px-2.5 py-0.5 rounded-full bg-white/10 text-[#EFE7DA]">
                    {selectedSale.status}
                  </span>
                </h3>
                <div className="text-xs text-[#EFE7DA]/65 mt-0.5">
                  {selectedSale.createdAt} · الكاشير: {selectedSale.userName} · العميل: {selectedSale.partyName || 'عميل نقدي'}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => void handleReprintCopy(selectedSale)}
                  className="brushed-btn px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-4 h-4 text-[#C9A66B]" />
                  <span>إعادة طباعة «نسخة»</span>
                </button>
                {user.role === 'manager' && selectedSale.status === 'completed' && (
                  <button
                    onClick={() => setVoidModalOpen(true)}
                    className="brushed-btn px-3.5 rounded-xl text-xs font-bold text-[#C8645A] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Ban className="w-4 h-4" />
                    <span>إلغاء الفاتورة (عكسي)</span>
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-2.5">
              {selectedSale.lines.map((line) => {
                const maxRet = line.qty - line.returnedQty;
                return (
                  <div key={line.id} className="bg-[#141210] border border-white/10 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold text-sm">{line.productNameSnapshot}</div>
                      <div className="text-xs text-[#EFE7DA]/60">
                        المباع: {line.qty} · المرتجع سابقاً: {line.returnedQty} · الصافي للقطعة: {formatEgp(Math.round(line.lineTotalPiasters / line.qty))}
                      </div>
                    </div>
                    {maxRet > 0 ? (
                      <div className="flex items-center gap-2">
                        <select
                          value={dispositionMap[line.id] ?? 'restock'}
                          onChange={(e) =>
                            setDispositionMap((prev) => ({ ...prev, [line.id]: e.target.value as 'restock' | 'damaged' }))
                          }
                          className="bg-[#0E0D0C] border border-white/15 rounded-lg px-2.5 py-2 text-xs"
                        >
                          <option value="restock">إرجاع للمخزون (سليم)</option>
                          <option value="damaged">تسجيل كتالف</option>
                        </select>
                        <input
                          type="number"
                          min={0}
                          max={maxRet}
                          value={returnQtyMap[line.id] ?? 0}
                          onChange={(e) =>
                            setReturnQtyMap((prev) => ({
                              ...prev,
                              [line.id]: Math.max(0, Math.min(maxRet, Number(e.target.value))),
                            }))
                          }
                          className="w-20 bg-[#0E0D0C] border border-[#C9A66B]/40 rounded-lg px-2 py-2 text-center font-bold"
                        />
                      </div>
                    ) : (
                      <span className="text-xs text-[#6FBF92]">تم إرجاعه بالكامل</span>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">سبب الإرجاع</label>
                <select value={reason} onChange={(e) => setReason(e.target.value)} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm">
                  {RETURN_REASONS.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">طريقة رد المبلغ</label>
                <select value={refundMethod} onChange={(e) => setRefundMethod(e.target.value as PaymentMethod)} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm">
                  {Object.entries(PAYMENT_METHOD_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>{lbl}</option>
                  ))}
                </select>
              </div>
            </div>

            <button
              onClick={() => {
                if (user.role === 'manager') {
                  void submitReturn();
                } else {
                  setManagerPinModalOpen(true);
                }
              }}
              className="gold-cta w-full rounded-xl text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>تنفيذ المرتجع ورد المبلغ</span>
            </button>
          </div>
        ) : (
          <div className="flex-1 leather-card rounded-2xl flex items-center justify-center text-sm text-[#EFE7DA]/45">
            ابحث برقم الفاتورة أو اختر فاتورة من السجل على اليسار
          </div>
        )}
      </div>

      {/* Left 5 cols: Recent Invoices & Returns Log */}
      <div className="lg:col-span-5 flex flex-col gap-4 min-h-0">
        <div className="flex-1 min-h-0 leather-card rounded-2xl p-4 flex flex-col">
          <h3 className="font-bold text-sm text-[#C9A66B] mb-2">أحدث الفواتير (اضغط للاختيار أو الطباعة)</h3>
          <div className="flex-1 overflow-y-auto space-y-2">
            {recentSales.map((s) => (
              <div
                key={s.id}
                onClick={() => selectSaleForAction(s)}
                className="bg-[#141210] border border-white/10 hover:border-[#C9A66B]/50 rounded-xl p-3 flex items-center justify-between cursor-pointer"
              >
                <div>
                  <div className="font-bold text-sm">{s.invoiceNumber} — {s.partyName || 'عميل نقدي'}</div>
                  <div className="text-[11px] text-[#EFE7DA]/55">{s.createdAt} · {s.status}</div>
                </div>
                <div className="font-black text-[#C9A66B]">{formatEgp(s.totalPiasters)}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="h-56 leather-card rounded-2xl p-4 flex flex-col">
          <h3 className="font-bold text-sm text-[#C9A66B] mb-2">سجل المرتجعات</h3>
          <div className="flex-1 overflow-y-auto space-y-2">
            {recentReturns.map((r) => (
              <div key={r.id} className="bg-[#141210] rounded-xl p-2.5 flex items-center justify-between text-xs">
                <div>
                  <div className="font-bold">{r.returnNumber} (أصل: {r.originalInvoiceNumber})</div>
                  <div className="text-[#EFE7DA]/60">{r.reason}</div>
                </div>
                <span className="font-bold text-[#C8645A]">-{formatEgp(r.totalRefundPiasters)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <ManagerPinModal
        open={managerPinModalOpen}
        title="موافقة المدير على المرتجع"
        description="المرتجع والاستبدال يتطلب موافقة المدير."
        onClose={() => setManagerPinModalOpen(false)}
        onApproved={(_mgr, pin) => void submitReturn(pin)}
      />

      {voidModalOpen && selectedSale && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="leather-card rounded-2xl w-full max-w-md p-5 space-y-3">
            <h3 className="text-lg font-bold text-[#C8645A]">إلغاء فاتورة {selectedSale.invoiceNumber}</h3>
            <p className="text-xs text-[#EFE7DA]/75">
              تُحفظ الفاتورة في السجل ولا تُحذف، بل تُنشئ حركة عكسية للمخزون والنقدية وتُسجّل في سجل المراجعة.
            </p>
            <input
              autoFocus
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="سبب الإلغاء الإلزامي..."
              className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm"
            />
            <div className="flex gap-2">
              <button
                onClick={async () => {
                  try {
                    const rev = await window.royalApi.sales.reverse(selectedSale.id, voidReason);
                    setVoidModalOpen(false);
                    setVoidReason('');
                    selectSaleForAction(rev);
                    flash('ok', `تم إلغاء الفاتورة ${rev.invoiceNumber} بحركة عكسية`);
                    void loadHistory();
                  } catch (err) {
                    flash('err', err instanceof Error ? err.message : 'تعذر الإلغاء');
                  }
                }}
                className="gold-cta flex-1 rounded-xl text-sm cursor-pointer"
              >
                تأكيد الإلغاء العكسي
              </button>
              <button onClick={() => setVoidModalOpen(false)} className="brushed-btn px-4 rounded-xl text-sm">
                تراجع
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
