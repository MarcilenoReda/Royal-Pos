import React, { useEffect, useMemo, useState } from 'react';
import { Banknote, CheckCircle2, CreditCard, Smartphone, UserCheck, X } from 'lucide-react';
import { PAYMENT_METHOD_LABELS } from '../../shared/constants';
import { formatEgp, fromPiasters, toPiasters } from '../../shared/currency';
import type { AppSettings, Party, PaymentEntry, PaymentMethod, Sale } from '../../shared/types';
import { buildSaleReceiptHtml, generateBarcodeSvgDataUri } from '../utils/receiptHtml';

export interface CartPreviewLine {
  productId: number;
  name: string;
  qty: number;
  unitPricePiasters: number;
  discountPiasters: number;
  serialNumber?: string | null;
  isUsed?: boolean;
}

interface PaymentModalProps {
  open: boolean;
  onClose: () => void;
  totalPiasters: number;
  subtotalPiasters: number;
  discountPiasters: number;
  taxPiasters: number;
  lines: CartPreviewLine[];
  selectedCustomer: Party | null;
  cashierName: string;
  settings: AppSettings;
  onConfirmPayment: (payments: PaymentEntry[]) => Promise<Sale>;
}

export const PaymentModal: React.FC<PaymentModalProps> = ({
  open,
  onClose,
  totalPiasters,
  subtotalPiasters,
  discountPiasters,
  taxPiasters,
  lines,
  selectedCustomer,
  cashierName,
  settings,
  onConfirmPayment,
}) => {
  const [activeMethod, setActiveMethod] = useState<PaymentMethod>('cash');
  const [amountInput, setAmountInput] = useState('');
  const [externalRef, setExternalRef] = useState('');
  const [splitPayments, setSplitPayments] = useState<PaymentEntry[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setActiveMethod('cash');
      setAmountInput(String(fromPiasters(totalPiasters)));
      setExternalRef('');
      setSplitPayments([]);
      setError('');
    }
  }, [open, totalPiasters]);

  const splitSumPiasters = useMemo(
    () => splitPayments.reduce((s, p) => s + p.amountPiasters, 0),
    [splitPayments]
  );

  const currentInputPiasters = toPiasters(amountInput || '0');
  const effectivePaidPiasters = splitPayments.length > 0 ? splitSumPiasters + currentInputPiasters : currentInputPiasters;
  const changePiasters = Math.max(0, effectivePaidPiasters - totalPiasters);
  const remainingPiasters = Math.max(0, totalPiasters - effectivePaidPiasters);

  const quickAmountsEgp = useMemo(() => {
    const exact = Math.ceil(fromPiasters(totalPiasters));
    const rounded500 = Math.ceil(exact / 500) * 500;
    const list = [exact];
    if (rounded500 > exact) list.push(rounded500);
    if (rounded500 + 500 > exact) list.push(rounded500 + 500);
    if (rounded500 + 1000 > exact) list.push(rounded500 + 1000);
    return Array.from(new Set(list)).slice(0, 4);
  }, [totalPiasters]);

  if (!open) return null;

  const appendKey = (k: string) => {
    if (k === 'clear') {
      setAmountInput('');
      return;
    }
    setAmountInput((prev) => (prev === '0' ? k : prev + k));
  };

  const addSplitPart = () => {
    if (currentInputPiasters <= 0) return;
    if (activeMethod === 'credit' && !selectedCustomer) {
      setError('يجب اختيار عميل مسجل للدفع الآجل');
      return;
    }
    setSplitPayments((prev) => [
      ...prev,
      { method: activeMethod, amountPiasters: currentInputPiasters, externalRef: externalRef.trim() || undefined },
    ]);
    const nextRem = Math.max(0, totalPiasters - (splitSumPiasters + currentInputPiasters));
    setAmountInput(nextRem > 0 ? String(fromPiasters(nextRem)) : '');
    setExternalRef('');
    setError('');
  };

  const handleConfirm = async () => {
    setError('');
    const finalPayments: PaymentEntry[] = [...splitPayments];
    if (currentInputPiasters > 0) {
      if (activeMethod === 'credit' && !selectedCustomer) {
        setError('البيع الآجل يتطلب اختيار عميل مسجل من شاشة البيع');
        return;
      }
      finalPayments.push({
        method: activeMethod,
        amountPiasters: currentInputPiasters,
        externalRef: externalRef.trim() || undefined,
      });
    }

    const sum = finalPayments.reduce((s, p) => s + p.amountPiasters, 0);
    if (sum < totalPiasters) {
      setError(`المبلغ المدفوع (${formatEgp(sum)}) أقل من المطلوب (${formatEgp(totalPiasters)})`);
      return;
    }

    setSubmitting(true);
    try {
      const savedSale = await onConfirmPayment(finalPayments);
      const html = buildSaleReceiptHtml(savedSale, settings, {
        paidAmountPiasters: sum,
        changePiasters: Math.max(0, sum - totalPiasters),
      });
      await window.royalApi.hardware.printHtml(html, {
        printerName: settings.printerName || undefined,
        widthMm: settings.receiptWidth === '58mm' ? 58 : 80,
        silent: Boolean(settings.printerName),
      });
      if (finalPayments.some((p) => p.method === 'cash')) {
        await window.royalApi.hardware.kickDrawer();
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إتمام الدفع');
    } finally {
      setSubmitting(false);
    }
  };

  const previewBarcode = generateBarcodeSvgDataUri('RS-001048', 32);

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="leather-card rounded-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#C9A66B]/20 flex items-center justify-between">
          <h2 className="text-xl font-bold text-[#EFE7DA]">الدفع وإصدار الإيصال</h2>
          <button onClick={onClose} className="brushed-btn px-4 rounded-xl text-sm flex items-center gap-2 cursor-pointer">
            <X className="w-4 h-4" />
            <span>إلغاء (Esc)</span>
          </button>
        </div>

        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5 p-6 overflow-auto">
          {/* Right 7 cols: Payment Controls */}
          <div className="lg:col-span-7 flex flex-col gap-4">
            {/* Payment Method Tabs */}
            <div className="grid grid-cols-4 gap-2.5">
              {(
                [
                  { id: 'cash', label: 'نقدي', icon: <Banknote className="w-5 h-5" /> },
                  { id: 'card', label: 'بطاقة', icon: <CreditCard className="w-5 h-5" /> },
                  { id: 'wallet', label: 'محفظة / إنستاباي', icon: <Smartphone className="w-5 h-5" /> },
                  { id: 'credit', label: 'آجل', icon: <UserCheck className="w-5 h-5" /> },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  onClick={() => setActiveMethod(m.id)}
                  className={`min-h-[56px] rounded-xl flex flex-col items-center justify-center gap-1 text-xs font-bold border transition-all cursor-pointer ${
                    activeMethod === m.id
                      ? 'bg-[#C9A66B] text-[#0E0D0C] border-[#E5C994]'
                      : 'bg-[#141210] text-[#EFE7DA]/80 border-[#C9A66B]/20 hover:border-[#C9A66B]/50'
                  }`}
                >
                  {m.icon}
                  <span>{m.label}</span>
                </button>
              ))}
            </div>

            {/* External Ref for Card/Wallet */}
            {(activeMethod === 'card' || activeMethod === 'wallet') && (
              <input
                type="text"
                value={externalRef}
                onChange={(e) => setExternalRef(e.target.value)}
                placeholder="رقم المرجع / العملية (اختياري)"
                className="w-full bg-[#0E0D0C] border border-[#C9A66B]/30 rounded-xl px-4 py-3 text-sm text-[#EFE7DA] focus:outline-none focus:border-[#C9A66B]"
              />
            )}

            {/* Required / Paid / Change Display */}
            <div className="grid grid-cols-3 gap-3">
              <div className="bg-[#141210] border border-[#C9A66B]/20 rounded-xl p-4 text-center">
                <div className="text-xs text-[#EFE7DA]/60">المطلوب</div>
                <div className="text-2xl font-black text-[#EFE7DA] mt-1">{formatEgp(totalPiasters, false)}</div>
              </div>
              <div className="bg-[#141210] border border-[#C9A66B]/50 rounded-xl p-4 text-center">
                <div className="text-xs text-[#C9A66B]">المدفوع</div>
                <div className="text-2xl font-black text-[#EFE7DA] mt-1">{formatEgp(effectivePaidPiasters, false)}</div>
              </div>
              <div
                className={`rounded-xl p-4 text-center border ${
                  remainingPiasters > 0
                    ? 'bg-[#C8645A]/15 border-[#C8645A]/45'
                    : 'bg-[#6FBF92]/15 border-[#6FBF92]/45'
                }`}
              >
                <div className="text-xs">{remainingPiasters > 0 ? 'المتبقي' : 'الباقي للعميل'}</div>
                <div
                  className={`text-3xl font-black mt-1 ${
                    remainingPiasters > 0 ? 'text-[#C8645A]' : 'text-[#6FBF92]'
                  }`}
                >
                  {formatEgp(remainingPiasters > 0 ? remainingPiasters : changePiasters, false)}
                </div>
              </div>
            </div>

            {/* Split payment chips */}
            {splitPayments.length > 0 && (
              <div className="flex flex-wrap gap-2 items-center bg-[#141210] p-2.5 rounded-xl border border-[#C9A66B]/20">
                <span className="text-xs text-[#EFE7DA]/60">دفعات مقسمة:</span>
                {splitPayments.map((sp, i) => (
                  <span key={i} className="px-2.5 py-1 rounded-lg bg-[#8A5A36]/50 text-xs flex items-center gap-2">
                    {PAYMENT_METHOD_LABELS[sp.method]}: {formatEgp(sp.amountPiasters)}
                    <button
                      onClick={() => setSplitPayments((prev) => prev.filter((_, idx) => idx !== i))}
                      className="text-[#C8645A] font-bold cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* Quick Amounts + Split Button */}
            <div className="flex flex-wrap gap-2">
              {quickAmountsEgp.map((amt, idx) => (
                <button
                  key={amt}
                  onClick={() => setAmountInput(String(amt))}
                  className="brushed-btn px-4 rounded-xl text-sm font-bold text-[#EFE7DA] flex-1 cursor-pointer"
                >
                  {idx === 0 ? `${amt} بالضبط` : amt.toLocaleString('en-US')}
                </button>
              ))}
              <button
                onClick={addSplitPart}
                disabled={currentInputPiasters <= 0}
                className="brushed-btn px-4 rounded-xl text-xs font-bold text-[#C9A66B] cursor-pointer"
              >
                + إضافة دفعة مقسّمة
              </button>
            </div>

            {/* Keypad */}
            <div className="grid grid-cols-3 gap-2" dir="ltr">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', '00'].map((k) => (
                <button
                  key={k}
                  onClick={() => appendKey(k)}
                  className="brushed-btn rounded-xl h-13 text-lg font-bold text-[#EFE7DA] cursor-pointer"
                >
                  {k === 'clear' ? 'مسح' : k}
                </button>
              ))}
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-[#C8645A]/15 border border-[#C8645A]/45 text-[#C8645A] text-sm">
                {error}
              </div>
            )}

            <button
              onClick={() => void handleConfirm()}
              disabled={submitting || effectivePaidPiasters < totalPiasters}
              className="gold-cta rounded-xl py-4 text-lg flex items-center justify-center gap-2 cursor-pointer"
            >
              <CheckCircle2 className="w-6 h-6" />
              <span>{submitting ? 'جاري الحفظ والطباعة...' : 'تأكيد وطباعة الإيصال (Enter)'}</span>
            </button>
          </div>

          {/* Left 5 cols: Live Thermal Receipt Preview */}
          <div className="lg:col-span-5 flex flex-col items-center">
            <div className="text-xs text-[#EFE7DA]/70 mb-2">معاينة الإيصال ({settings.receiptWidth})</div>
            <div
              className={`bg-white text-black rounded-lg shadow-2xl p-4 text-xs overflow-auto max-h-[560px] ${
                settings.receiptWidth === '58mm' ? 'w-[240px]' : 'w-[310px]'
              }`}
            >
              <div className="text-center border-b border-dashed border-black/40 pb-2 mb-2">
                <div className="font-black text-base tracking-wider">{settings.shopName}</div>
                <div className="text-[11px] opacity-80">{settings.shopAddress} · {settings.shopPhone}</div>
              </div>
              <div className="flex justify-between text-[11px] mb-1">
                <span>كاشير: {cashierName}</span>
                <span>{selectedCustomer?.name || 'عميل نقدي'}</span>
              </div>
              <div className="border-t border-dashed border-black/40 my-2 pt-2 space-y-1.5">
                {lines.map((l, idx) => (
                  <div key={idx} className="flex justify-between gap-2">
                    <div>
                      <span className="font-bold">{l.name}</span> × {l.qty}
                      {l.isUsed && <span className="text-[10px] mr-1">[مستعمل]</span>}
                      {l.serialNumber && <div className="text-[10px] opacity-75">SN: {l.serialNumber}</div>}
                    </div>
                    <span className="font-bold whitespace-nowrap">
                      {formatEgp(l.unitPricePiasters * l.qty - l.discountPiasters, false)}
                    </span>
                  </div>
                ))}
              </div>
              <div className="border-t border-dashed border-black/40 mt-2 pt-2 space-y-1">
                <div className="flex justify-between">
                  <span>المجموع الفرعي</span>
                  <span>{formatEgp(subtotalPiasters, false)}</span>
                </div>
                {discountPiasters > 0 && (
                  <div className="flex justify-between">
                    <span>الخصم</span>
                    <span>-{formatEgp(discountPiasters, false)}</span>
                  </div>
                )}
                {taxPiasters > 0 && (
                  <div className="flex justify-between">
                    <span>الضريبة</span>
                    <span>{formatEgp(taxPiasters, false)}</span>
                  </div>
                )}
                <div className="flex justify-between text-base font-black pt-1">
                  <span>الإجمالي</span>
                  <span>{formatEgp(totalPiasters)}</span>
                </div>
                <div className="flex justify-between text-[11px]">
                  <span>المدفوع</span>
                  <span>{formatEgp(effectivePaidPiasters)}</span>
                </div>
                {changePiasters > 0 && (
                  <div className="flex justify-between text-[11px] font-bold">
                    <span>الباقي</span>
                    <span>{formatEgp(changePiasters)}</span>
                  </div>
                )}
              </div>
              {previewBarcode && (
                <div className="text-center mt-3">
                  <img src={previewBarcode} alt="barcode" className="mx-auto max-w-[90%]" />
                </div>
              )}
              <div className="text-center text-[10px] border-t border-dashed border-black/40 mt-2 pt-2">
                <div>{settings.receiptPolicy}</div>
                <div className="font-bold mt-1">شكراً لزيارتكم</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
