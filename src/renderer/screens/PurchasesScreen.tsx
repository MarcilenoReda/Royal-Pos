import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Eye,
  FileText,
  History,
  PackagePlus,
  Printer,
  RotateCcw,
  Shield,
  Smartphone,
  Trash2,
  Truck,
} from 'lucide-react';
import { DEFAULT_INSPECTION, PAYMENT_METHOD_LABELS, USED_RATINGS } from '../../shared/constants';
import { formatEgp, fromPiasters, toPiasters } from '../../shared/currency';
import type {
  AppSettings,
  Party,
  PaymentMethod,
  Product,
  Purchase,
  SerialUnit,
  UsedConditionRating,
  UsedInspectionChecklist,
  User,
} from '../../shared/types';
import { buildBarcodeLabelsHtml, buildUsedPurchaseReceiptHtml } from '../utils/receiptHtml';

interface PurchasesScreenProps {
  user: User;
  settings: AppSettings;
}

type SubTab = 'supplier_purchase' | 'used_device' | 'purchase_return' | 'suppliers';

interface DraftPurchaseLine {
  product: Product;
  qty: number;
  costEgp: string;
  sellEgp: string;
  batchNumber: string;
  expiryDate: string;
}

export const PurchasesScreen: React.FC<PurchasesScreenProps> = ({ user, settings }) => {
  const canSupplierPurchase = user.role === 'manager' || user.role === 'storekeeper';
  const [subTab, setSubTab] = useState<SubTab>(canSupplierPurchase ? 'supplier_purchase' : 'used_device');

  const [suppliers, setSuppliers] = useState<Party[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [usedUnits, setUsedUnits] = useState<SerialUnit[]>([]);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Supplier purchase form
  const [selectedSupplierId, setSelectedSupplierId] = useState<number>(0);
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [draftLines, setDraftLines] = useState<DraftPurchaseLine[]>([]);
  const [shippingEgp, setShippingEgp] = useState('0');
  const [paidEgp, setPaidEgp] = useState('');
  const [purMethod, setPurMethod] = useState<PaymentMethod>('cash');

  // Used device form
  const [sellerName, setSellerName] = useState('');
  const [sellerPhone, setSellerPhone] = useState('');
  const [sellerNationalId, setSellerNationalId] = useState('');
  const [sellerIdPhoto, setSellerIdPhoto] = useState<string | null>(null);
  const [usedProductId, setUsedProductId] = useState<number | ''>('');
  const [usedProductName, setUsedProductName] = useState('');
  const [usedSerial, setUsedSerial] = useState('');
  const [usedColor, setUsedColor] = useState('');
  const [usedAccessories, setUsedAccessories] = useState('');
  const [usedRating, setUsedRating] = useState<UsedConditionRating>('جيد جداً');
  const [inspection, setInspection] = useState<UsedInspectionChecklist>({ ...DEFAULT_INSPECTION });
  const [devicePhotos, setDevicePhotos] = useState<string[]>([]);
  const [usedBuyEgp, setUsedBuyEgp] = useState('');
  const [usedRepairEgp, setUsedRepairEgp] = useState('0');
  const [usedSellEgp, setUsedSellEgp] = useState('');
  const [usedWarrantyDays, setUsedWarrantyDays] = useState('14');
  const [usedPayMethod, setUsedPayMethod] = useState<Exclude<PaymentMethod, 'credit'>>('cash');
  const [serialDupHistory, setSerialDupHistory] = useState<SerialUnit[]>([]);
  const [confirmBelowCost, setConfirmBelowCost] = useState(false);

  // Manager viewing encrypted ID photo or approving pending used device
  const [viewedIdPhoto, setViewedIdPhoto] = useState<string | null>(null);
  const [approvingUnit, setApprovingUnit] = useState<SerialUnit | null>(null);
  const [approveBuyEgp, setApproveBuyEgp] = useState('');
  const [approveSellEgp, setApproveSellEgp] = useState('');
  const [approveRepairEgp, setApproveRepairEgp] = useState('0');

  // Purchase Return state
  const [retPurchaseId, setRetPurchaseId] = useState<number>(0);
  const [retReason, setRetReason] = useState('');
  const [retQuantities, setRetQuantities] = useState<Record<number, number>>({});

  // Supplier modal
  const [newSupName, setNewSupName] = useState('');
  const [newSupPhone, setNewSupPhone] = useState('');

  const flash = (type: 'ok' | 'err', text: string) => {
    setNotice({ type, text });
    setTimeout(() => setNotice(null), 5000);
  };

  const loadAll = useCallback(async () => {
    const [sups, prods, usedList] = await Promise.all([
      window.royalApi.parties.list('supplier'),
      window.royalApi.inventory.listProducts({ limit: 300 }),
      window.royalApi.inventory.listSerialUnits({ onlyUsed: true }),
    ]);
    setSuppliers(sups);
    if (sups.length && !selectedSupplierId) setSelectedSupplierId(sups[0].id);
    setProducts(prods);
    setUsedUnits(usedList);
    if (canSupplierPurchase) {
      const purs = await window.royalApi.purchases.list(50);
      setPurchases(purs);
      if (purs.length && !retPurchaseId) setRetPurchaseId(purs[0].id);
    }
  }, [canSupplierPurchase, selectedSupplierId, retPurchaseId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Supplier Purchase helpers
  const addProductToPurchase = (p: Product) => {
    setDraftLines((prev) => {
      const existing = prev.find((l) => l.product.id === p.id);
      if (existing) {
        return prev.map((l) => (l.product.id === p.id ? { ...l, qty: l.qty + 1 } : l));
      }
      return [
        ...prev,
        {
          product: p,
          qty: 1,
          costEgp: String(fromPiasters(p.costPiasters)),
          sellEgp: String(fromPiasters(p.sellPricePiasters)),
          batchNumber: `B-${Date.now().toString().slice(-4)}`,
          expiryDate: '',
        },
      ];
    });
  };

  const handlePurBarcode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!barcodeInput.trim()) return;
    const res = await window.royalApi.inventory.scanCode(barcodeInput.trim());
    if (res.kind === 'product' && res.product) {
      addProductToPurchase(res.product);
      setBarcodeInput('');
    } else {
      const matched = products.filter((p) => p.name.includes(barcodeInput.trim()) || p.barcode.includes(barcodeInput.trim()));
      if (matched.length === 1) {
        addProductToPurchase(matched[0]);
        setBarcodeInput('');
      } else {
        flash('err', 'لم يتم العثور على الصنف');
      }
    }
  };

  const purLinesSubtotal = draftLines.reduce((s, l) => s + l.qty * toPiasters(l.costEgp || '0'), 0);
  const purShippingPiasters = toPiasters(shippingEgp || '0');
  const purTotalPiasters = purLinesSubtotal + purShippingPiasters;
  const purPaidPiasters = paidEgp === '' ? purTotalPiasters : toPiasters(paidEgp);

  const handleSaveSupplierPurchase = async (printLabels: boolean) => {
    try {
      const saved = await window.royalApi.purchases.createSupplierPurchase({
        partyId: selectedSupplierId,
        supplierInvoiceNo,
        lines: draftLines.map((l) => ({
          productId: l.product.id,
          qty: l.qty,
          costPiasters: toPiasters(l.costEgp || '0'),
          sellPricePiasters: toPiasters(l.sellEgp || '0'),
          batchNumber: l.batchNumber || null,
          expiryDate: l.expiryDate || null,
        })),
        shippingCostPiasters: purShippingPiasters,
        paidPiasters: purMethod === 'credit' ? 0 : purPaidPiasters,
        paymentMethod: purMethod,
      });
      if (printLabels) {
        const html = buildBarcodeLabelsHtml(
          saved.lines.map((l) => ({
            name: l.productName,
            barcode: l.barcode,
            pricePiasters: l.sellPricePiasters,
            qty: l.qty,
          })),
          settings.shopName
        );
        await window.royalApi.hardware.printHtml(html, {
          printerName: settings.labelPrinterName || undefined,
          silent: Boolean(settings.labelPrinterName),
        });
      }
      setDraftLines([]);
      setSupplierInvoiceNo('');
      setShippingEgp('0');
      setPaidEgp('');
      flash('ok', `تم حفظ فاتورة الشراء ${saved.invoiceNumber} وتحديث المخزون ومتوسط التكلفة`);
      void loadAll();
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'تعذر حفظ فاتورة الشراء');
    }
  };

  // File -> DataURL helper
  const readImageFile = (file: File, cb: (dataUrl: string) => void) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') cb(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const checkDuplicateSerial = async (sn: string) => {
    if (!sn.trim()) {
      setSerialDupHistory([]);
      return;
    }
    const hist = await window.royalApi.inventory.checkSerialHistory(sn.trim());
    setSerialDupHistory(hist);
  };

  const usedBuyPiasters = toPiasters(usedBuyEgp || '0');
  const usedRepairPiasters = toPiasters(usedRepairEgp || '0');
  const usedSellPiasters = toPiasters(usedSellEgp || '0');
  const expectedUsedProfit = usedSellPiasters - (usedBuyPiasters + usedRepairPiasters);

  const handleSubmitUsedDevice = async (approveNow: boolean) => {
    try {
      const res = await window.royalApi.purchases.receiveUsedDevice({
        sellerName,
        sellerPhone,
        sellerNationalId,
        sellerIdPhotoDataUrl: sellerIdPhoto,
        productId: usedProductId === '' ? null : Number(usedProductId),
        productName: usedProductName,
        serialNumber: usedSerial,
        color: usedColor || null,
        accessories: usedAccessories || null,
        conditionRating: usedRating,
        inspection,
        devicePhotos,
        costPiasters: usedBuyPiasters,
        repairCostPiasters: usedRepairPiasters,
        sellPricePiasters: usedSellPiasters,
        warrantyDays: Number(usedWarrantyDays || 14),
        paymentMethod: usedPayMethod,
        approveNow,
        confirmSellBelowCost: confirmBelowCost,
      });

      if (approveNow) {
        const html = buildUsedPurchaseReceiptHtml(res.unit, settings);
        await window.royalApi.hardware.printHtml(html, {
          printerName: settings.printerName || undefined,
          silent: Boolean(settings.printerName),
        });
      }

      setSellerName('');
      setSellerPhone('');
      setSellerNationalId('');
      setSellerIdPhoto(null);
      setUsedProductId('');
      setUsedProductName('');
      setUsedSerial('');
      setUsedColor('');
      setUsedAccessories('');
      setInspection({ ...DEFAULT_INSPECTION });
      setDevicePhotos([]);
      setUsedBuyEgp('');
      setUsedRepairEgp('0');
      setUsedSellEgp('');
      setSerialDupHistory([]);
      setConfirmBelowCost(false);

      flash(
        'ok',
        approveNow
          ? `تم اعتماد الجهاز المستعمل (${res.unit.barcode}) وإضافته للمخزون وطباعة إقرار الملكية`
          : 'تم حفظ طلب الجهاز المستعمل بحالة «بانتظار التسعير» ليراجعه المدير'
      );
      void loadAll();
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'تعذر تسجيل الجهاز المستعمل');
    }
  };

  return (
    <div className="h-full flex flex-col gap-4 min-h-0">
      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex gap-2">
          {canSupplierPurchase && (
            <button
              onClick={() => setSubTab('supplier_purchase')}
              className={`px-4 min-h-[48px] rounded-xl text-sm font-bold flex items-center gap-2 cursor-pointer ${
                subTab === 'supplier_purchase' ? 'bg-[#C9A66B] text-[#0E0D0C]' : 'brushed-btn text-[#EFE7DA]'
              }`}
            >
              <PackagePlus className="w-4 h-4" />
              <span>من مورد</span>
            </button>
          )}
          <button
            onClick={() => setSubTab('used_device')}
            className={`px-4 min-h-[48px] rounded-xl text-sm font-bold flex items-center gap-2 cursor-pointer ${
              subTab === 'used_device' ? 'bg-[#C9A66B] text-[#0E0D0C]' : 'brushed-btn text-[#EFE7DA]'
            }`}
          >
            <Smartphone className="w-4 h-4" />
            <span>من عميل (مستعمل)</span>
          </button>
          {canSupplierPurchase && (
            <>
              <button
                onClick={() => setSubTab('purchase_return')}
                className={`px-4 min-h-[48px] rounded-xl text-sm font-bold flex items-center gap-2 cursor-pointer ${
                  subTab === 'purchase_return' ? 'bg-[#C9A66B] text-[#0E0D0C]' : 'brushed-btn text-[#EFE7DA]'
                }`}
              >
                <RotateCcw className="w-4 h-4" />
                <span>مرتجع مشتريات</span>
              </button>
              <button
                onClick={() => setSubTab('suppliers')}
                className={`px-4 min-h-[48px] rounded-xl text-sm font-bold flex items-center gap-2 cursor-pointer ${
                  subTab === 'suppliers' ? 'bg-[#C9A66B] text-[#0E0D0C]' : 'brushed-btn text-[#EFE7DA]'
                }`}
              >
                <Truck className="w-4 h-4" />
                <span>الموردين والحسابات</span>
              </button>
            </>
          )}
        </div>
      </div>

      {notice && (
        <div
          className={`px-4 py-3 rounded-xl text-sm font-semibold flex items-center gap-2 shrink-0 ${
            notice.type === 'ok'
              ? 'bg-[#6FBF92]/20 border border-[#6FBF92]/50 text-[#6FBF92]'
              : 'bg-[#C8645A]/20 border border-[#C8645A]/50 text-[#C8645A]'
          }`}
        >
          {notice.type === 'ok' ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* TAB 1: SUPPLIER PURCHASE */}
      {subTab === 'supplier_purchase' && canSupplierPurchase && (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 leather-card rounded-2xl p-4 flex flex-col gap-3 min-h-0">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">المورد</label>
                <select
                  value={selectedSupplierId}
                  onChange={(e) => setSelectedSupplierId(Number(e.target.value))}
                  className="w-full bg-[#0E0D0C] border border-[#C9A66B]/30 rounded-xl px-3 py-2.5 text-sm"
                >
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">رقم فاتورة المورد</label>
                <input
                  value={supplierInvoiceNo}
                  onChange={(e) => setSupplierInvoiceNo(e.target.value)}
                  placeholder="SUP-3321"
                  className="w-full bg-[#0E0D0C] border border-[#C9A66B]/30 rounded-xl px-3 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">اختر صنفاً سريعاً</label>
                <select
                  onChange={(e) => {
                    const p = products.find((x) => x.id === Number(e.target.value));
                    if (p) addProductToPurchase(p);
                    e.target.value = '';
                  }}
                  className="w-full bg-[#0E0D0C] border border-[#C9A66B]/30 rounded-xl px-3 py-2.5 text-sm"
                >
                  <option value="">-- إضافة صنف --</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.barcode})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <form onSubmit={handlePurBarcode}>
              <input
                value={barcodeInput}
                onChange={(e) => setBarcodeInput(e.target.value)}
                placeholder="امسح باركود الصنف المستلم لإضافته..."
                className="w-full bg-[#0E0D0C] border border-[#C9A66B]/35 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-[#E0A55A]"
              />
            </form>

            <div className="flex-1 min-h-0 overflow-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-[#C9A66B] border-b border-[#C9A66B]/20">
                  <tr>
                    <th className="py-2 text-right">الصنف</th>
                    <th className="py-2 text-center w-20">الكمية</th>
                    <th className="py-2 text-center w-24">سعر الشراء</th>
                    <th className="py-2 text-center w-24">سعر البيع</th>
                    <th className="py-2 text-center w-28">تاريخ الصلاحية</th>
                    <th className="py-2 text-left w-24">الإجمالي</th>
                    <th className="py-2 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {draftLines.map((l, idx) => {
                    const lineTotal = l.qty * toPiasters(l.costEgp || '0');
                    return (
                      <tr key={l.product.id}>
                        <td className="py-2.5 font-semibold">{l.product.name}</td>
                        <td className="py-2.5 text-center">
                          <input
                            type="number"
                            min={1}
                            value={l.qty}
                            onChange={(e) =>
                              setDraftLines((prev) =>
                                prev.map((x, i) => (i === idx ? { ...x, qty: Math.max(1, Number(e.target.value)) } : x))
                              )
                            }
                            className="w-16 bg-[#0E0D0C] border border-white/15 rounded-lg px-2 py-1 text-center"
                          />
                        </td>
                        <td className="py-2.5 text-center">
                          <input
                            type="number"
                            value={l.costEgp}
                            onChange={(e) =>
                              setDraftLines((prev) => prev.map((x, i) => (i === idx ? { ...x, costEgp: e.target.value } : x)))
                            }
                            className="w-20 bg-[#0E0D0C] border border-white/15 rounded-lg px-2 py-1 text-center"
                          />
                        </td>
                        <td className="py-2.5 text-center">
                          <input
                            type="number"
                            disabled={user.role !== 'manager'}
                            value={l.sellEgp}
                            onChange={(e) =>
                              setDraftLines((prev) => prev.map((x, i) => (i === idx ? { ...x, sellEgp: e.target.value } : x)))
                            }
                            className="w-20 bg-[#0E0D0C] border border-white/15 rounded-lg px-2 py-1 text-center disabled:opacity-50"
                          />
                        </td>
                        <td className="py-2.5 text-center">
                          <input
                            type="date"
                            value={l.expiryDate}
                            onChange={(e) =>
                              setDraftLines((prev) => prev.map((x, i) => (i === idx ? { ...x, expiryDate: e.target.value } : x)))
                            }
                            className="bg-[#0E0D0C] border border-white/15 rounded-lg px-2 py-1 text-xs"
                          />
                        </td>
                        <td className="py-2.5 text-left font-bold text-[#C9A66B]">{formatEgp(lineTotal, false)}</td>
                        <td className="py-2.5 text-center">
                          <button
                            onClick={() => setDraftLines((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-[#C8645A] cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {draftLines.length === 0 && (
                <div className="text-center py-14 text-sm text-[#EFE7DA]/40">امسح أو اختر الأصناف لإضافتها لفاتورة الشراء</div>
              )}
            </div>
          </div>

          <div className="lg:col-span-4 leather-card rounded-2xl p-5 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <h3 className="font-bold text-lg text-[#C9A66B]">ملخص فاتورة الشراء</h3>
              <div className="flex justify-between text-sm">
                <span className="text-[#EFE7DA]/70">عدد القطع</span>
                <span className="font-bold">{draftLines.reduce((s, l) => s + l.qty, 0)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-[#EFE7DA]/70">إجمالي البضاعة</span>
                <span className="font-bold">{formatEgp(purLinesSubtotal)}</span>
              </div>
              <div className="flex justify-between items-center text-sm">
                <span className="text-[#EFE7DA]/70">مصاريف نقل</span>
                <input
                  type="number"
                  min={0}
                  value={shippingEgp}
                  onChange={(e) => setShippingEgp(e.target.value)}
                  className="w-24 bg-[#0E0D0C] border border-white/15 rounded-lg px-2 py-1 text-left"
                />
              </div>
              <div className="stitch-divider pt-3 flex justify-between items-baseline">
                <span className="font-bold">الإجمالي</span>
                <span className="text-3xl font-black text-[#C9A66B]">{formatEgp(purTotalPiasters)}</span>
              </div>
              <div>
                <label className="text-xs text-[#EFE7DA]/70 block mb-1">طريقة الدفع للمورد</label>
                <select
                  value={purMethod}
                  onChange={(e) => setPurMethod(e.target.value as PaymentMethod)}
                  className="w-full bg-[#0E0D0C] border border-[#C9A66B]/30 rounded-xl px-3 py-2.5 text-sm"
                >
                  <option value="cash">نقدي (من الدرج)</option>
                  <option value="card">بطاقة / تحويل بنكي</option>
                  <option value="wallet">محفظة / إنستاباي</option>
                  <option value="credit">آجل بالكامل على حساب المورد</option>
                </select>
              </div>
              {purMethod !== 'credit' && (
                <div>
                  <label className="text-xs text-[#EFE7DA]/70 block mb-1">المدفوع للمورد (ج.م) — اتركه فارغاً للدفع الكامل</label>
                  <input
                    type="number"
                    min={0}
                    value={paidEgp}
                    onChange={(e) => setPaidEgp(e.target.value)}
                    placeholder={String(fromPiasters(purTotalPiasters))}
                    className="w-full bg-[#0E0D0C] border border-[#C9A66B]/30 rounded-xl px-3 py-2.5 text-sm"
                  />
                  <div className="text-xs text-[#E0A55A] mt-1">
                    المتبقي (آجل لحساب المورد): {formatEgp(Math.max(0, purTotalPiasters - purPaidPiasters))}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2.5">
              <button
                disabled={draftLines.length === 0}
                onClick={() => void handleSaveSupplierPurchase(true)}
                className="brushed-btn w-full rounded-xl text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <Printer className="w-4 h-4 text-[#C9A66B]" />
                <span>حفظ + طباعة ملصقات الباركود</span>
              </button>
              <button
                disabled={draftLines.length === 0}
                onClick={() => void handleSaveSupplierPurchase(false)}
                className="gold-cta w-full rounded-xl text-base cursor-pointer"
              >
                حفظ وإضافة للمخزون
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: USED DEVICE PURCHASE */}
      {subTab === 'used_device' && (
        <div className="flex-1 min-h-0 overflow-y-auto space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Col 1: Seller & Device Info */}
            <div className="lg:col-span-4 leather-card rounded-2xl p-4 space-y-3">
              <h3 className="font-bold text-[#C9A66B] text-sm">1. بيانات العميل البائع</h3>
              <input
                value={sellerName}
                onChange={(e) => setSellerName(e.target.value)}
                placeholder="اسم العميل البائع *"
                className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={sellerPhone}
                  onChange={(e) => setSellerPhone(e.target.value)}
                  placeholder="الهاتف *"
                  className="bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm"
                />
                <input
                  value={sellerNationalId}
                  onChange={(e) => setSellerNationalId(e.target.value)}
                  placeholder="الرقم القومي"
                  className="bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm"
                />
              </div>
              <label className="brushed-btn rounded-xl px-4 flex items-center justify-center gap-2 text-xs font-bold cursor-pointer">
                <Shield className="w-4 h-4 text-[#C9A66B]" />
                <span>{sellerIdPhoto ? 'تم إرفاق صورة البطاقة (ستُحفظ مشفرة)' : 'إرفاق صورة البطاقة (مشفرة للمدير فقط)'}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) readImageFile(f, setSellerIdPhoto);
                  }}
                />
              </label>

              <div className="stitch-divider pt-3 space-y-2.5">
                <h3 className="font-bold text-[#C9A66B] text-sm">2. بيانات الجهاز</h3>
                <select
                  value={usedProductId}
                  onChange={(e) => {
                    const id = e.target.value ? Number(e.target.value) : '';
                    setUsedProductId(id);
                    const p = products.find((x) => x.id === id);
                    if (p) setUsedProductName(p.name);
                  }}
                  className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm"
                >
                  <option value="">-- اختر موديل من الكتالوج (أو اكتب يدوياً) --</option>
                  {products
                    .filter((p) => p.category === 'أجهزة')
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
                <input
                  value={usedProductName}
                  onChange={(e) => setUsedProductName(e.target.value)}
                  placeholder="اسم / موديل الجهاز *"
                  className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={usedSerial}
                    onChange={(e) => {
                      setUsedSerial(e.target.value);
                      void checkDuplicateSerial(e.target.value);
                    }}
                    placeholder="السيريال *"
                    className="bg-[#0E0D0C] border border-[#C9A66B]/35 rounded-xl px-3 py-2.5 text-sm"
                  />
                  <input
                    value={usedColor}
                    onChange={(e) => setUsedColor(e.target.value)}
                    placeholder="اللون"
                    className="bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm"
                  />
                </div>
                {serialDupHistory.length > 0 && (
                  <div className="p-2.5 rounded-xl bg-[#E0A55A]/15 border border-[#E0A55A]/50 text-[#E0A55A] text-xs space-y-1">
                    <div className="font-bold flex items-center gap-1">
                      <History className="w-4 h-4" />
                      تنبيه: السيريال مسجل مسبقاً ({serialDupHistory.length} مرات)!
                    </div>
                    {serialDupHistory.map((h) => (
                      <div key={h.id} className="opacity-90">
                        {h.createdAt} — الحالة: {h.status} — البائع: {h.sellerName || '-'}
                      </div>
                    ))}
                  </div>
                )}
                <input
                  value={usedAccessories}
                  onChange={(e) => setUsedAccessories(e.target.value)}
                  placeholder="الملحقات المستلمة (مثال: شاحن فقط / بالعلبة)"
                  className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm"
                />
              </div>
            </div>

            {/* Col 2: Inspection Checklist & Photos */}
            <div className="lg:col-span-4 leather-card rounded-2xl p-4 space-y-3">
              <h3 className="font-bold text-[#C9A66B] text-sm">3. فحص الحالة والصور</h3>
              {(
                [
                  ['screenAndButtons', 'الشاشة والأزرار', ['سليم', 'عطل جزئي', 'تالف']],
                  ['batteryAndCharging', 'البطارية والشحن', ['سليم', 'ضعيف', 'تالف']],
                  ['podOrCoilPort', 'منفذ الخرطوشة / الكويل', ['سليم', 'خدوش', 'تالف']],
                  ['exteriorBody', 'الهيكل الخارجي', ['سليم', 'خدوش خفيفة', 'خدوش واضحة', 'كسر']],
                  ['boxAndAccessories', 'العلبة والملحقات', ['كاملة', 'ناقصة', 'بدون علبة']],
                ] as const
              ).map(([field, label, opts]) => (
                <div key={field} className="flex items-center justify-between gap-2 bg-[#141210] px-3 py-2 rounded-xl">
                  <span className="text-xs font-semibold">{label}</span>
                  <select
                    value={inspection[field]}
                    onChange={(e) => setInspection((prev) => ({ ...prev, [field]: e.target.value }))}
                    className="bg-[#0E0D0C] border border-[#C9A66B]/30 rounded-lg px-2 py-1 text-xs font-bold text-[#6FBF92]"
                  >
                    {opts.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </div>
              ))}

              <div>
                <div className="text-xs text-[#EFE7DA]/70 mb-1.5">التقييم العام</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {USED_RATINGS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setUsedRating(r)}
                      className={`py-2 rounded-lg text-xs font-bold cursor-pointer ${
                        usedRating === r ? 'bg-[#C9A66B] text-[#0E0D0C]' : 'bg-[#141210] border border-white/10'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              <textarea
                rows={2}
                value={inspection.notes}
                onChange={(e) => setInspection((prev) => ({ ...prev, notes: e.target.value }))}
                placeholder="ملاحظات الفحص..."
                className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2 text-xs"
              />

              <div>
                <label className="brushed-btn rounded-xl px-3 flex items-center justify-center gap-2 text-xs cursor-pointer">
                  <Camera className="w-4 h-4 text-[#C9A66B]" />
                  <span>إرفاق صور الجهاز ({devicePhotos.length})</span>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? []).slice(0, 4);
                      files.forEach((f) => readImageFile(f, (url) => setDevicePhotos((prev) => [...prev, url].slice(0, 4))));
                    }}
                  />
                </label>
                {devicePhotos.length > 0 && (
                  <div className="flex gap-2 mt-2">
                    {devicePhotos.map((src, i) => (
                      <img key={i} src={src} alt="device" className="w-12 h-12 rounded-lg object-cover border border-[#C9A66B]/40" />
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Col 3: Pricing & Approval */}
            <div className="lg:col-span-4 leather-card rounded-2xl p-4 flex flex-col justify-between gap-3">
              <div className="space-y-3">
                <h3 className="font-bold text-[#C9A66B] text-sm">4. التسعير والاعتماد</h3>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-[#EFE7DA]/65 block mb-1">سعر الشراء (ج.م)</label>
                    <input
                      type="number"
                      value={usedBuyEgp}
                      onChange={(e) => setUsedBuyEgp(e.target.value)}
                      placeholder="900"
                      className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-lg font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-[#EFE7DA]/65 block mb-1">مصاريف الإصلاح (ج.م)</label>
                    <input
                      type="number"
                      value={usedRepairEgp}
                      onChange={(e) => setUsedRepairEgp(e.target.value)}
                      placeholder="0"
                      className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-lg font-bold"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-xs text-[#EFE7DA]/65 block mb-1">سعر البيع (ج.م)</label>
                  <input
                    type="number"
                    value={usedSellEgp}
                    onChange={(e) => setUsedSellEgp(e.target.value)}
                    placeholder="1300"
                    className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-lg font-bold"
                  />
                </div>

                <div
                  className={`p-3 rounded-xl flex justify-between items-center border ${
                    expectedUsedProfit >= 0
                      ? 'bg-[#6FBF92]/15 border-[#6FBF92]/40 text-[#6FBF92]'
                      : 'bg-[#C8645A]/15 border-[#C8645A]/40 text-[#C8645A]'
                  }`}
                >
                  <span className="text-xs font-bold">الربح المتوقع</span>
                  <span className="text-lg font-black">{formatEgp(expectedUsedProfit)}</span>
                </div>

                {usedSellPiasters > 0 && expectedUsedProfit < 0 && (
                  <label className="flex items-center gap-2 text-xs text-[#E0A55A] cursor-pointer">
                    <input type="checkbox" checked={confirmBelowCost} onChange={(e) => setConfirmBelowCost(e.target.checked)} />
                    <span>تأكيد البيع بسعر أقل من التكلفة</span>
                  </label>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-xs text-[#EFE7DA]/65 block mb-1">ضمان المحل (أيام)</label>
                    <input
                      type="number"
                      value={usedWarrantyDays}
                      onChange={(e) => setUsedWarrantyDays(e.target.value)}
                      className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-[#EFE7DA]/65 block mb-1">الدفع للعميل</label>
                    <select
                      value={usedPayMethod}
                      onChange={(e) => setUsedPayMethod(e.target.value as Exclude<PaymentMethod, 'credit'>)}
                      className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2 text-sm"
                    >
                      <option value="cash">نقدي من الدرج</option>
                      <option value="wallet">محفظة / إنستاباي</option>
                      <option value="card">تحويل بنكي</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <button
                  onClick={() => void handleSubmitUsedDevice(false)}
                  className="brushed-btn w-full rounded-xl text-sm cursor-pointer"
                >
                  حفظ بانتظار التسعير (بدون دفع)
                </button>
                {user.role === 'manager' && (
                  <button
                    onClick={() => void handleSubmitUsedDevice(true)}
                    className="gold-cta w-full rounded-xl text-sm cursor-pointer"
                  >
                    اعتماد وإضافة للمخزون + طباعة إقرار الملكية
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Pending & Stocked Used Devices Table */}
          <div className="leather-card rounded-2xl p-4">
            <h3 className="font-bold text-base mb-3 text-[#C9A66B]">سجل الأجهزة المستعملة وبانتظار التسعير</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-[#EFE7DA]/60 border-b border-white/10">
                  <tr>
                    <th className="py-2 text-right">الجهاز</th>
                    <th className="py-2 text-right">السيريال</th>
                    <th className="py-2 text-right">البائع</th>
                    <th className="py-2 text-center">التقييم</th>
                    <th className="py-2 text-center">التكلفة</th>
                    <th className="py-2 text-center">البيع</th>
                    <th className="py-2 text-center">الحالة</th>
                    <th className="py-2 text-left">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {usedUnits.map((u) => (
                    <tr key={u.id}>
                      <td className="py-2.5 font-semibold">{u.productName}</td>
                      <td className="py-2.5 text-xs">{u.serialNumber}</td>
                      <td className="py-2.5 text-xs">{u.sellerName || '-'} ({u.sellerPhone || '-'})</td>
                      <td className="py-2.5 text-center text-xs">{u.conditionRating}</td>
                      <td className="py-2.5 text-center">{user.role !== 'cashier' ? formatEgp(u.costPiasters + u.repairCostPiasters) : '—'}</td>
                      <td className="py-2.5 text-center font-bold text-[#C9A66B]">{formatEgp(u.sellPricePiasters)}</td>
                      <td className="py-2.5 text-center">
                        <span
                          className={`text-xs px-2.5 py-0.5 rounded-full ${
                            u.status === 'pending_pricing'
                              ? 'bg-[#E0A55A]/20 text-[#E0A55A]'
                              : u.status === 'in_stock'
                                ? 'bg-[#6FBF92]/20 text-[#6FBF92]'
                                : 'bg-white/10 text-[#EFE7DA]/70'
                          }`}
                        >
                          {u.status === 'pending_pricing' ? 'بانتظار التسعير' : u.status === 'in_stock' ? 'متاح بالمخزون' : u.status}
                        </span>
                      </td>
                      <td className="py-2.5 text-left flex justify-end gap-2">
                        {user.role === 'manager' && u.status === 'pending_pricing' && (
                          <button
                            onClick={() => {
                              setApprovingUnit(u);
                              setApproveBuyEgp(String(fromPiasters(u.costPiasters)));
                              setApproveSellEgp(String(fromPiasters(u.sellPricePiasters)));
                              setApproveRepairEgp(String(fromPiasters(u.repairCostPiasters)));
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#C9A66B] text-[#0E0D0C] text-xs font-bold cursor-pointer"
                          >
                            تسعير واعتماد
                          </button>
                        )}
                        {user.role === 'manager' && u.hasIdPhoto && (
                          <button
                            onClick={async () => {
                              const img = await window.royalApi.purchases.getUsedDeviceIdPhoto(u.id);
                              if (img) setViewedIdPhoto(img);
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-[#141210] border border-white/15 text-xs flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5 text-[#C9A66B]" />
                            البطاقة
                          </button>
                        )}
                        <button
                          onClick={async () => {
                            const html = buildUsedPurchaseReceiptHtml(u, settings);
                            await window.royalApi.hardware.printHtml(html, { printerName: settings.printerName || undefined });
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-[#141210] border border-white/15 text-xs flex items-center gap-1 cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          إقرار
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: PURCHASE RETURN */}
      {subTab === 'purchase_return' && canSupplierPurchase && (
        <div className="leather-card rounded-2xl p-5 space-y-4">
          <h3 className="font-bold text-lg text-[#C9A66B]">مرتجع مشتريات لمورد</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <select
              value={retPurchaseId}
              onChange={(e) => {
                setRetPurchaseId(Number(e.target.value));
                setRetQuantities({});
              }}
              className="bg-[#0E0D0C] border border-[#C9A66B]/30 rounded-xl px-4 py-3 text-sm"
            >
              {purchases.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.invoiceNumber} — {p.partyName} ({formatEgp(p.totalPiasters)})
                </option>
              ))}
            </select>
            <input
              value={retReason}
              onChange={(e) => setRetReason(e.target.value)}
              placeholder="سبب الإرجاع للمورد..."
              className="bg-[#0E0D0C] border border-[#C9A66B]/30 rounded-xl px-4 py-3 text-sm"
            />
          </div>

          {purchases
            .find((p) => p.id === retPurchaseId)
            ?.lines.map((l) => (
              <div key={l.id} className="bg-[#141210] rounded-xl p-3 flex items-center justify-between">
                <div>
                  <div className="font-bold text-sm">{l.productName}</div>
                  <div className="text-xs text-[#EFE7DA]/60">
                    المشتراة: {l.qty} × {formatEgp(l.costPiasters)}
                  </div>
                </div>
                <input
                  type="number"
                  min={0}
                  max={l.qty}
                  value={retQuantities[l.productId] ?? 0}
                  onChange={(e) => setRetQuantities((prev) => ({ ...prev, [l.productId]: Number(e.target.value) }))}
                  className="w-24 bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2 text-center"
                />
              </div>
            ))}

          <button
            onClick={async () => {
              try {
                const items = Object.entries(retQuantities)
                  .filter(([, q]) => q > 0)
                  .map(([pid, qty]) => ({ productId: Number(pid), qty }));
                await window.royalApi.purchases.returnToSupplier({
                  purchaseId: retPurchaseId,
                  items,
                  refundMethod: 'credit',
                  reason: retReason || 'مرتجع مشتريات',
                });
                setRetQuantities({});
                setRetReason('');
                flash('ok', 'تم تسجيل مرتجع المشتريات وخصمه من حساب المورد والمخزون');
                void loadAll();
              } catch (err) {
                flash('err', err instanceof Error ? err.message : 'تعذر تسجيل المرتجع');
              }
            }}
            className="gold-cta px-6 rounded-xl text-sm cursor-pointer"
          >
            تنفيذ مرتجع المشتريات
          </button>
        </div>
      )}

      {/* TAB 4: SUPPLIERS */}
      {subTab === 'suppliers' && canSupplierPurchase && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 leather-card rounded-2xl p-4 space-y-3">
            <h3 className="font-bold text-base text-[#C9A66B]">قائمة الموردين والمستحقات</h3>
            {suppliers.map((s) => (
              <div key={s.id} className="bg-[#141210] rounded-xl p-3 flex items-center justify-between">
                <div>
                  <div className="font-bold">{s.name}</div>
                  <div className="text-xs text-[#EFE7DA]/60">{s.phone}</div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="text-left">
                    <div className="text-xs text-[#EFE7DA]/60">الرصيد المستحق</div>
                    <div className="font-black text-[#E0A55A]">{formatEgp(s.balancePiasters)}</div>
                  </div>
                  {s.balancePiasters > 0 && (
                    <button
                      onClick={async () => {
                        await window.royalApi.parties.settleBalance({
                          partyId: s.id,
                          amountPiasters: s.balancePiasters,
                          method: 'cash',
                          direction: 'pay_supplier',
                        });
                        flash('ok', `تم سداد مستحقات المورد ${s.name}`);
                        void loadAll();
                      }}
                      className="gold-cta px-4 rounded-xl text-xs cursor-pointer"
                    >
                      سداد نقدي كامل
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="lg:col-span-4 leather-card rounded-2xl p-4 space-y-3">
            <h3 className="font-bold text-base text-[#C9A66B]">إضافة مورد جديد</h3>
            <input
              value={newSupName}
              onChange={(e) => setNewSupName(e.target.value)}
              placeholder="اسم المورد أو الشركة"
              className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm"
            />
            <input
              value={newSupPhone}
              onChange={(e) => setNewSupPhone(e.target.value)}
              placeholder="رقم الهاتف"
              className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm"
            />
            <button
              onClick={async () => {
                if (!newSupName.trim()) return;
                await window.royalApi.parties.upsert({ type: 'supplier', name: newSupName, phone: newSupPhone || '01000000000' });
                setNewSupName('');
                setNewSupPhone('');
                flash('ok', 'تم إضافة المورد');
                void loadAll();
              }}
              className="gold-cta w-full rounded-xl text-sm cursor-pointer"
            >
              حفظ المورد
            </button>
          </div>
        </div>
      )}

      {/* Approve Pending Used Device Modal */}
      {approvingUnit && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="leather-card rounded-2xl w-full max-w-md p-5 space-y-3">
            <h3 className="text-lg font-bold text-[#C9A66B]">اعتماد وتسعير: {approvingUnit.productName}</h3>
            <input
              type="number"
              value={approveBuyEgp}
              onChange={(e) => setApproveBuyEgp(e.target.value)}
              placeholder="سعر الشراء (ج.م)"
              className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm"
            />
            <input
              type="number"
              value={approveRepairEgp}
              onChange={(e) => setApproveRepairEgp(e.target.value)}
              placeholder="مصاريف الإصلاح (ج.م)"
              className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm"
            />
            <input
              type="number"
              value={approveSellEgp}
              onChange={(e) => setApproveSellEgp(e.target.value)}
              placeholder="سعر البيع (ج.م)"
              className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm"
            />
            <div className="flex gap-2">
              <button
                onClick={async () => {
                  try {
                    const updated = await window.royalApi.purchases.approvePendingUsedDevice({
                      serialUnitId: approvingUnit.id,
                      costPiasters: toPiasters(approveBuyEgp),
                      repairCostPiasters: toPiasters(approveRepairEgp),
                      sellPricePiasters: toPiasters(approveSellEgp),
                      warrantyDays: approvingUnit.warrantyDays || 14,
                      paymentMethod: 'cash',
                      confirmSellBelowCost: true,
                    });
                    const html = buildUsedPurchaseReceiptHtml(updated, settings);
                    await window.royalApi.hardware.printHtml(html, { printerName: settings.printerName || undefined });
                    setApprovingUnit(null);
                    flash('ok', 'تم اعتماد الجهاز المستعمل وخصم المبلغ من الدرج');
                    void loadAll();
                  } catch (err) {
                    flash('err', err instanceof Error ? err.message : 'تعذر الاعتماد');
                  }
                }}
                className="gold-cta flex-1 rounded-xl text-sm cursor-pointer"
              >
                اعتماد وإضافة للمخزون
              </button>
              <button onClick={() => setApprovingUnit(null)} className="brushed-btn px-4 rounded-xl text-sm">
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manager Encrypted ID Photo Modal */}
      {viewedIdPhoto && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" onClick={() => setViewedIdPhoto(null)}>
          <div className="leather-card rounded-2xl p-4 max-w-lg w-full text-center space-y-3" onClick={(e) => e.stopPropagation()}>
            <h4 className="font-bold text-[#C9A66B]">صورة البطاقة (فك تشفير للمدير فقط)</h4>
            <img src={viewedIdPhoto} alt="ID" className="max-h-96 mx-auto rounded-xl" />
            <button onClick={() => setViewedIdPhoto(null)} className="brushed-btn w-full rounded-xl text-sm">
              إغلاق
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
