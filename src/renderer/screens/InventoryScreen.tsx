import React, { useCallback, useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Barcode,
  ClipboardCheck,
  FileSpreadsheet,
  Plus,
  Printer,
  Search,
  Trash2,
} from 'lucide-react';
import { PRODUCT_CATEGORIES } from '../../shared/constants';
import { formatEgp, fromPiasters, toPiasters } from '../../shared/currency';
import { hasPermission } from '../../shared/permissions';
import type { AppSettings, Product, StocktakeSessionItem, User } from '../../shared/types';
import { ManagerPinModal } from '../components/ManagerPinModal';
import { buildBarcodeLabelsHtml } from '../utils/receiptHtml';

interface InventoryScreenProps {
  user: User;
  settings: AppSettings;
}

export const InventoryScreen: React.FC<InventoryScreenProps> = ({ user, settings }) => {
  const canViewCost = hasPermission(user.role, 'finance.view_cost');
  const canManage = user.role === 'manager' || user.role === 'storekeeper';

  const [products, setProducts] = useState<Product[]>([]);
  const [kpis, setKpis] = useState({ totalProducts: 0, categoryCount: 0, totalStockValuePiasters: 0, lowStockCount: 0, expiringSoonCount: 0 });
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('الكل');
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Add/Edit Product Modal
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | undefined>(undefined);
  const [formName, setFormName] = useState('');
  const [formBarcode, setFormBarcode] = useState('');
  const [formCategory, setFormCategory] = useState<string>('أجهزة');
  const [formSellEgp, setFormSellEgp] = useState('');
  const [formCostEgp, setFormCostEgp] = useState('');
  const [formMinStock, setFormMinStock] = useState('5');
  const [formInitQty, setFormInitQty] = useState('0');
  const [formInitExpiry, setFormInitExpiry] = useState('');
  const [formFlavor, setFormFlavor] = useState('');
  const [formNicotine, setFormNicotine] = useState('');
  const [formVolume, setFormVolume] = useState('');
  const [formResistance, setFormResistance] = useState('');
  const [formColor, setFormColor] = useState('');
  const [formEtaCode, setFormEtaCode] = useState('');
  const [formIsSerialized, setFormIsSerialized] = useState(false);
  const [formTrackExpiry, setFormTrackExpiry] = useState(false);

  // Stocktake Mode
  const [stocktakeOpen, setStocktakeOpen] = useState(false);
  const [stocktakeItems, setStocktakeItems] = useState<StocktakeSessionItem[]>([]);
  const [stocktakeScan, setStocktakeScan] = useState('');
  const [managerPinOpen, setManagerPinOpen] = useState(false);

  // Damaged Stock Modal
  const [damagedProduct, setDamagedProduct] = useState<Product | null>(null);
  const [damagedQty, setDamagedQty] = useState('1');
  const [damagedReason, setDamagedReason] = useState('');

  const flash = (type: 'ok' | 'err', text: string) => {
    setNotice({ type, text });
    setTimeout(() => setNotice(null), 4500);
  };

  const loadData = useCallback(async () => {
    const [list, k] = await Promise.all([
      window.royalApi.inventory.listProducts({ search: search || undefined, category: categoryFilter, limit: 300 }),
      window.royalApi.inventory.getKPIs(),
    ]);
    setProducts(list);
    setKpis(k);
  }, [search, categoryFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openProductForm = (p?: Product) => {
    if (p) {
      setEditingId(p.id);
      setFormName(p.name);
      setFormBarcode(p.barcode);
      setFormCategory(p.category);
      setFormSellEgp(String(fromPiasters(p.sellPricePiasters)));
      setFormCostEgp(String(fromPiasters(p.costPiasters)));
      setFormMinStock(String(p.minStock));
      setFormInitQty('0');
      setFormInitExpiry('');
      setFormFlavor(p.flavor || '');
      setFormNicotine(p.nicotine || '');
      setFormVolume(p.volume || '');
      setFormResistance(p.resistance || '');
      setFormColor(p.color || '');
      setFormEtaCode(p.etaCode || '');
      setFormIsSerialized(p.isSerialized);
      setFormTrackExpiry(p.trackExpiry);
    } else {
      setEditingId(undefined);
      setFormName('');
      setFormBarcode('');
      setFormCategory('أجهزة');
      setFormSellEgp('');
      setFormCostEgp('');
      setFormMinStock('5');
      setFormInitQty('0');
      setFormInitExpiry('');
      setFormFlavor('');
      setFormNicotine('');
      setFormVolume('');
      setFormResistance('');
      setFormColor('');
      setFormEtaCode('');
      setFormIsSerialized(false);
      setFormTrackExpiry(false);
    }
    setEditModalOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await window.royalApi.inventory.upsertProduct({
        id: editingId,
        name: formName,
        barcode: formBarcode || undefined,
        category: formCategory,
        sellPricePiasters: toPiasters(formSellEgp || '0'),
        costPiasters: toPiasters(formCostEgp || '0'),
        minStock: Number(formMinStock || 5),
        isSerialized: formIsSerialized,
        trackExpiry: formTrackExpiry,
        flavor: formFlavor || null,
        nicotine: formNicotine || null,
        volume: formVolume || null,
        resistance: formResistance || null,
        color: formColor || null,
        etaCode: formEtaCode || null,
        initialQty: editingId ? undefined : Number(formInitQty || 0),
        initialExpiryDate: editingId ? undefined : formInitExpiry || null,
      });
      setEditModalOpen(false);
      flash('ok', editingId ? 'تم تحديث بيانات الصنف' : 'تم إضافة الصنف الجديد بنجاح');
      void loadData();
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'تعذر حفظ الصنف');
    }
  };

  const handleExcelImport = (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const wb = XLSX.read(reader.result, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws);
        const res = await window.royalApi.inventory.importExcelRows(jsonRows);
        flash('ok', `تم الاستيراد بنجاح: ${res.inserted} صنف جديد، ${res.updated} صنف محدث`);
        void loadData();
      } catch (err) {
        flash('err', err instanceof Error ? err.message : 'فشل قراءة ملف Excel');
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const startStocktake = async () => {
    const all = await window.royalApi.inventory.listProducts({ limit: 1000 });
    setStocktakeItems(
      all.map((p) => ({
        productId: p.id,
        productName: p.name,
        barcode: p.barcode,
        systemQty: p.stockQty ?? 0,
        countedQty: 0,
        variance: -(p.stockQty ?? 0),
        costPiasters: p.costPiasters,
      }))
    );
    setStocktakeOpen(true);
  };

  const handleStocktakeScan = (e: React.FormEvent) => {
    e.preventDefault();
    const code = stocktakeScan.trim();
    if (!code) return;
    setStocktakeItems((prev) =>
      prev.map((item) => {
        if (item.barcode === code) {
          const counted = item.countedQty + 1;
          return { ...item, countedQty: counted, variance: counted - item.systemQty };
        }
        return item;
      })
    );
    setStocktakeScan('');
  };

  const submitStocktake = async (managerPin?: string) => {
    try {
      await window.royalApi.inventory.applyStocktake(stocktakeItems, managerPin);
      setStocktakeOpen(false);
      setManagerPinOpen(false);
      flash('ok', 'تم اعتماد الجرد وتسوية فروقات المخزون بنجاح');
      void loadData();
    } catch (err) {
      flash('err', err instanceof Error ? err.message : 'تعذر اعتماد الجرد');
    }
  };

  const getStatusBadge = (p: Product) => {
    const today = new Date().toISOString().slice(0, 10);
    const qty = p.stockQty ?? 0;
    if (p.trackExpiry && p.nearestExpiry && p.nearestExpiry < today) {
      return { text: 'منتهي الصلاحية', cls: 'bg-[#C8645A]/20 text-[#C8645A]' };
    }
    if (qty <= 0) return { text: 'نافد', cls: 'bg-[#C8645A]/20 text-[#C8645A]' };
    if (qty <= p.minStock) return { text: 'منخفض', cls: 'bg-[#E0A55A]/20 text-[#E0A55A]' };
    return { text: 'متوفر', cls: 'bg-[#6FBF92]/20 text-[#6FBF92]' };
  };

  return (
    <div className="h-full flex flex-col gap-4 min-h-0">
      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 shrink-0">
        <div className="leather-card rounded-2xl p-4">
          <div className="text-xs text-[#EFE7DA]/65">إجمالي الأصناف</div>
          <div className="text-3xl font-black text-[#EFE7DA] mt-1">{kpis.totalProducts}</div>
          <div className="text-xs text-[#C9A66B] mt-1">في {kpis.categoryCount} تصنيفات</div>
        </div>
        <div className="leather-card rounded-2xl p-4">
          <div className="text-xs text-[#EFE7DA]/65">قيمة المخزون (بالتكلفة)</div>
          <div className="text-3xl font-black text-[#C9A66B] mt-1">
            {canViewCost ? formatEgp(kpis.totalStockValuePiasters) : '—'}
          </div>
          <div className="text-xs text-[#EFE7DA]/50 mt-1">للمدير وأمين المخزن</div>
        </div>
        <div className="leather-card rounded-2xl p-4">
          <div className="text-xs text-[#EFE7DA]/65">أصناف قاربت على النفاذ</div>
          <div className="text-3xl font-black text-[#E0A55A] mt-1">{kpis.lowStockCount}</div>
          <div className="text-xs text-[#EFE7DA]/55 mt-1">تحتاج طلب شراء</div>
        </div>
        <div className="leather-card rounded-2xl p-4">
          <div className="text-xs text-[#EFE7DA]/65">قرب انتهاء الصلاحية</div>
          <div className="text-3xl font-black text-[#C8645A] mt-1">{kpis.expiringSoonCount}</div>
          <div className="text-xs text-[#EFE7DA]/55 mt-1">خلال 90 يوماً</div>
        </div>
      </div>

      {notice && (
        <div
          className={`px-4 py-2.5 rounded-xl text-sm font-semibold shrink-0 ${
            notice.type === 'ok'
              ? 'bg-[#6FBF92]/20 border border-[#6FBF92]/45 text-[#6FBF92]'
              : 'bg-[#C8645A]/20 border border-[#C8645A]/45 text-[#C8645A]'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-[#C9A66B] absolute right-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ابحث بالاسم أو الباركود أو النكهة..."
            className="w-full h-12 bg-[#1F1C18] border border-[#C9A66B]/25 rounded-xl pr-10 pl-4 text-sm"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="h-12 bg-[#1F1C18] border border-[#C9A66B]/25 rounded-xl px-4 text-sm"
        >
          <option value="الكل">كل التصنيفات</option>
          {PRODUCT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        {canManage && (
          <>
            <button onClick={() => void startStocktake()} className="brushed-btn px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer">
              <ClipboardCheck className="w-4 h-4 text-[#C9A66B]" />
              <span>جرد المخزون</span>
            </button>
            <label className="brushed-btn px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer">
              <FileSpreadsheet className="w-4 h-4 text-[#6FBF92]" />
              <span>استيراد Excel</span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleExcelImport(f);
                }}
              />
            </label>
            <button onClick={() => openProductForm()} className="gold-cta px-5 rounded-xl text-sm flex items-center gap-1.5 cursor-pointer">
              <Plus className="w-4 h-4" />
              <span>صنف جديد</span>
            </button>
          </>
        )}
      </div>

      {/* Products Table */}
      <div className="flex-1 min-h-0 leather-card rounded-2xl p-4 overflow-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-[#C9A66B] border-b border-[#C9A66B]/20">
            <tr>
              <th className="py-2.5 text-right">الصنف</th>
              <th className="py-2.5 text-right">الباركود</th>
              <th className="py-2.5 text-right">التصنيف</th>
              {canViewCost && <th className="py-2.5 text-center">التكلفة</th>}
              <th className="py-2.5 text-center">البيع</th>
              <th className="py-2.5 text-center">الكمية</th>
              <th className="py-2.5 text-center">الصلاحية</th>
              <th className="py-2.5 text-center">الحالة</th>
              {canManage && <th className="py-2.5 text-left">إجراءات</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {products.map((p) => {
              const st = getStatusBadge(p);
              const details = [p.flavor, p.nicotine, p.volume, p.resistance, p.color].filter(Boolean).join(' · ');
              return (
                <tr key={p.id} className="hover:bg-white/[0.02]">
                  <td className="py-2.5">
                    <div className="font-semibold">{p.name}</div>
                    {details && <div className="text-[11px] text-[#EFE7DA]/55">{details}</div>}
                  </td>
                  <td className="py-2.5 text-xs text-[#EFE7DA]/80">{p.barcode}</td>
                  <td className="py-2.5 text-xs">{p.category}</td>
                  {canViewCost && <td className="py-2.5 text-center">{formatEgp(p.costPiasters, false)}</td>}
                  <td className="py-2.5 text-center font-bold text-[#C9A66B]">{formatEgp(p.sellPricePiasters, false)}</td>
                  <td className="py-2.5 text-center font-bold">{p.stockQty ?? 0}</td>
                  <td className="py-2.5 text-center text-xs">{p.nearestExpiry || '—'}</td>
                  <td className="py-2.5 text-center">
                    <span className={`text-xs px-2.5 py-0.5 rounded-full font-semibold ${st.cls}`}>{st.text}</span>
                  </td>
                  {canManage && (
                    <td className="py-2.5 text-left flex justify-end gap-1.5">
                      <button
                        onClick={async () => {
                          const html = buildBarcodeLabelsHtml(
                            [{ name: p.name, barcode: p.barcode, pricePiasters: p.sellPricePiasters, qty: 1 }],
                            settings.shopName
                          );
                          await window.royalApi.hardware.printHtml(html, { printerName: settings.labelPrinterName || undefined });
                        }}
                        title="طباعة ملصق باركود"
                        className="p-2 rounded-lg bg-[#141210] border border-white/10 hover:border-[#C9A66B] cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5 text-[#C9A66B]" />
                      </button>
                      <button
                        onClick={() => openProductForm(p)}
                        className="px-2.5 py-1 rounded-lg bg-[#141210] border border-white/10 text-xs hover:border-[#C9A66B] cursor-pointer"
                      >
                        تعديل
                      </button>
                      <button
                        onClick={() => {
                          setDamagedProduct(p);
                          setDamagedQty('1');
                          setDamagedReason('');
                        }}
                        title="تسجيل تالف"
                        className="p-2 rounded-lg bg-[#141210] border border-white/10 hover:border-[#C8645A] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-[#C8645A]" />
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Add / Edit Product Modal */}
      {editModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form onSubmit={handleSaveProduct} className="leather-card rounded-2xl w-full max-w-2xl p-6 space-y-4 max-h-[92vh] overflow-y-auto">
            <h3 className="text-lg font-bold text-[#C9A66B]">{editingId ? 'تعديل الصنف' : 'إضافة صنف جديد'}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">اسم الصنف *</label>
                <input required value={formName} onChange={(e) => setFormName(e.target.value)} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm" />
              </div>
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">الباركود (يولّد تلقائياً إذا تُرك فارغاً)</label>
                <input value={formBarcode} onChange={(e) => setFormBarcode(e.target.value)} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm" />
              </div>
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">التصنيف</label>
                <select value={formCategory} onChange={(e) => setFormCategory(e.target.value)} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm">
                  {PRODUCT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">حد التنبيه (أقل كمية)</label>
                <input type="number" value={formMinStock} onChange={(e) => setFormMinStock(e.target.value)} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm" />
              </div>
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">سعر التكلفة (ج.م)</label>
                <input type="number" value={formCostEgp} onChange={(e) => setFormCostEgp(e.target.value)} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm" />
              </div>
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">سعر البيع (ج.م)</label>
                <input
                  type="number"
                  disabled={Boolean(editingId && user.role !== 'manager')}
                  value={formSellEgp}
                  onChange={(e) => setFormSellEgp(e.target.value)}
                  className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm disabled:opacity-50"
                />
              </div>
              {!editingId && (
                <>
                  <div>
                    <label className="text-xs text-[#EFE7DA]/65 block mb-1">الرصيد الافتتاحي</label>
                    <input type="number" value={formInitQty} onChange={(e) => setFormInitQty(e.target.value)} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm" />
                  </div>
                  <div>
                    <label className="text-xs text-[#EFE7DA]/65 block mb-1">تاريخ الصلاحية (للسوائل)</label>
                    <input type="date" value={formInitExpiry} onChange={(e) => setFormInitExpiry(e.target.value)} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm" />
                  </div>
                </>
              )}
            </div>

            <div className="stitch-divider pt-3">
              <div className="text-xs font-bold text-[#C9A66B] mb-2">خصائص الفيب (Vape Attributes) وكود الضرائب</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <input value={formFlavor} onChange={(e) => setFormFlavor(e.target.value)} placeholder="النكهة (مثال: توت)" className="bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2 text-xs" />
                <input value={formNicotine} onChange={(e) => setFormNicotine(e.target.value)} placeholder="النيكوتين (35mg)" className="bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2 text-xs" />
                <input value={formVolume} onChange={(e) => setFormVolume(e.target.value)} placeholder="الحجم (30ml)" className="bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2 text-xs" />
                <input value={formResistance} onChange={(e) => setFormResistance(e.target.value)} placeholder="المقاومة (0.8Ω)" className="bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2 text-xs" />
                <input value={formColor} onChange={(e) => setFormColor(e.target.value)} placeholder="اللون" className="bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2 text-xs" />
                <input value={formEtaCode} onChange={(e) => setFormEtaCode(e.target.value)} placeholder="كود الإيصال الإلكتروني (GPC)" className="bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2 text-xs" />
              </div>
            </div>

            <div className="flex gap-6 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={formIsSerialized} onChange={(e) => setFormIsSerialized(e.target.checked)} className="w-4 h-4 accent-[#C9A66B]" />
                <span>يتتبع بالسيريال (أجهزة)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={formTrackExpiry} onChange={(e) => setFormTrackExpiry(e.target.checked)} className="w-4 h-4 accent-[#C9A66B]" />
                <span>يتتبع الصلاحية والتشغيلة (سوائل)</span>
              </label>
            </div>

            <div className="flex gap-3 pt-2">
              <button type="submit" className="gold-cta flex-1 rounded-xl text-sm cursor-pointer">حفظ الصنف</button>
              <button type="button" onClick={() => setEditModalOpen(false)} className="brushed-btn px-5 rounded-xl text-sm">إلغاء</button>
            </div>
          </form>
        </div>
      )}

      {/* Stocktake Modal */}
      {stocktakeOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <div className="leather-card rounded-2xl w-full max-w-4xl max-h-[90vh] p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#C9A66B]">جرد المخزون بالباركود وتقرير الفروقات</h3>
              <button onClick={() => setStocktakeOpen(false)} className="brushed-btn px-4 rounded-xl text-xs">إغلاق</button>
            </div>
            <form onSubmit={handleStocktakeScan} className="relative">
              <Barcode className="w-4 h-4 text-[#C9A66B] absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                autoFocus
                value={stocktakeScan}
                onChange={(e) => setStocktakeScan(e.target.value)}
                placeholder="امسح باركود القطعة لزيادة العد الفعلي +1..."
                className="w-full bg-[#0E0D0C] border border-[#C9A66B]/35 rounded-xl pr-10 pl-4 py-3 text-sm"
              />
            </form>
            <div className="flex-1 overflow-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-[#C9A66B] border-b border-white/10">
                  <tr>
                    <th className="py-2 text-right">الصنف</th>
                    <th className="py-2 text-center">رصيد النظام</th>
                    <th className="py-2 text-center">العد الفعلي</th>
                    <th className="py-2 text-center">الفرق</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {stocktakeItems.map((it, idx) => (
                    <tr key={it.productId}>
                      <td className="py-2">{it.productName} <span className="text-xs opacity-50">({it.barcode})</span></td>
                      <td className="py-2 text-center">{it.systemQty}</td>
                      <td className="py-2 text-center">
                        <input
                          type="number"
                          min={0}
                          value={it.countedQty}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value));
                            setStocktakeItems((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, countedQty: val, variance: val - x.systemQty } : x))
                            );
                          }}
                          className="w-20 bg-[#0E0D0C] border border-white/15 rounded-lg px-2 py-1 text-center"
                        />
                      </td>
                      <td className={`py-2 text-center font-bold ${it.variance === 0 ? 'text-[#6FBF92]' : 'text-[#C8645A]'}`}>
                        {it.variance > 0 ? `+${it.variance}` : it.variance}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button
              onClick={() => {
                if (user.role === 'manager') {
                  void submitStocktake();
                } else {
                  setManagerPinOpen(true);
                }
              }}
              className="gold-cta w-full rounded-xl text-sm cursor-pointer"
            >
              اعتماد الفروقات وتحديث المخزون
            </button>
          </div>
        </div>
      )}

      {/* Damaged Stock Modal */}
      {damagedProduct && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="leather-card rounded-2xl w-full max-w-md p-5 space-y-3">
            <h3 className="text-lg font-bold text-[#C8645A] flex items-center gap-2">
              <AlertTriangle className="w-5 h-5" />
              تسجيل تالف: {damagedProduct.name}
            </h3>
            <input
              type="number"
              min={1}
              value={damagedQty}
              onChange={(e) => setDamagedQty(e.target.value)}
              placeholder="الكمية التالفة"
              className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm"
            />
            <input
              value={damagedReason}
              onChange={(e) => setDamagedReason(e.target.value)}
              placeholder="السبب (كسر / تسريب / انتهاء صلاحية)..."
              className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm"
            />
            <div className="flex gap-2">
              <button
                onClick={async () => {
                  try {
                    await window.royalApi.inventory.recordDamaged({
                      productId: damagedProduct.id,
                      qty: Number(damagedQty),
                      reason: damagedReason,
                    });
                    setDamagedProduct(null);
                    flash('ok', 'تم تسجيل التالف وخصمه من المخزون');
                    void loadData();
                  } catch (err) {
                    flash('err', err instanceof Error ? err.message : 'تعذر التسجيل');
                  }
                }}
                className="gold-cta flex-1 rounded-xl text-sm cursor-pointer"
              >
                تأكيد الإتلاف
              </button>
              <button onClick={() => setDamagedProduct(null)} className="brushed-btn px-4 rounded-xl text-sm">إلغاء</button>
            </div>
          </div>
        </div>
      )}

      <ManagerPinModal
        open={managerPinOpen}
        title="اعتماد المدير لتسوية الجرد"
        description="تسوية فروقات الجرد تتطلب موافقة المدير."
        onClose={() => setManagerPinOpen(false)}
        onApproved={(_mgr, pin) => void submitStocktake(pin)}
      />
    </div>
  );
};
