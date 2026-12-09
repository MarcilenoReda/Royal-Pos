import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArchiveRestore,
  Barcode,
  CheckSquare,
  FolderClock,
  PauseCircle,
  RotateCcw,
  Search,
  Trash2,
  Unlock,
  UserPlus,
  Users,
} from 'lucide-react';
import { PRODUCT_CATEGORIES } from '../../shared/constants';
import { formatEgp, fromPiasters, toPiasters } from '../../shared/currency';
import type { AppSettings, Party, Product, Sale, SerialUnit, User } from '../../shared/types';
import { ManagerPinModal } from '../components/ManagerPinModal';
import { PaymentModal } from './PaymentModal';

interface CartItem {
  key: string;
  product: Product;
  serialUnit?: SerialUnit;
  qty: number;
  unitPricePiasters: number;
  discountPiasters: number;
}

interface PosScreenProps {
  user: User;
  settings: AppSettings;
  onGoToReturns: () => void;
}

export const PosScreen: React.FC<PosScreenProps> = ({ user, settings, onGoToReturns }) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [usedUnits, setUsedUnits] = useState<SerialUnit[]>([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('الكل');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [invoiceDiscountEgp, setInvoiceDiscountEgp] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<Party | null>(null);
  const [customers, setCustomers] = useState<Party[]>([]);
  const [heldSales, setHeldSales] = useState<Sale[]>([]);
  const [editingHeldId, setEditingHeldId] = useState<number | null>(null);
  const [ageVerified, setAgeVerified] = useState(false);

  // Modals
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [heldModalOpen, setHeldModalOpen] = useState(false);
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [serialPickerProduct, setSerialPickerProduct] = useState<Product | null>(null);
  const [availableSerials, setAvailableSerials] = useState<SerialUnit[]>([]);
  const [drawerModalOpen, setDrawerModalOpen] = useState(false);
  const [drawerReason, setDrawerReason] = useState('');

  // Manager PIN override for high discount
  const [managerPinModalOpen, setManagerPinModalOpen] = useState(false);
  const [managerPinForSale, setManagerPinForSale] = useState<string | undefined>(undefined);

  // Quick add customer inside modal
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');

  const [banner, setBanner] = useState<{ type: 'error' | 'info'; text: string } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const loadData = useCallback(async () => {
    const [prods, held, custs, used] = await Promise.all([
      window.royalApi.inventory.listProducts({ search: search || undefined, category, limit: 150 }),
      window.royalApi.sales.list({ status: 'held', limit: 30 }),
      window.royalApi.parties.list('customer'),
      window.royalApi.inventory.listSerialUnits({ onlyInStock: true, onlyUsed: true }),
    ]);
    setProducts(prods);
    setHeldSales(held);
    setCustomers(custs);
    setUsedUnits(used);
  }, [search, category]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Keep barcode field focused when idle
  useEffect(() => {
    if (!paymentOpen && !heldModalOpen && !customerModalOpen && !serialPickerProduct && !drawerModalOpen && !managerPinModalOpen) {
      searchInputRef.current?.focus();
    }
  }, [paymentOpen, heldModalOpen, customerModalOpen, serialPickerProduct, drawerModalOpen, managerPinModalOpen]);

  const showNotice = (type: 'error' | 'info', text: string) => {
    setBanner({ type, text });
    setTimeout(() => setBanner(null), 4500);
  };

  const subtotalPiasters = useMemo(
    () => cart.reduce((sum, item) => sum + item.unitPricePiasters * item.qty - item.discountPiasters, 0),
    [cart]
  );
  const invoiceDiscountPiasters = useMemo(
    () => Math.min(subtotalPiasters, Math.max(0, toPiasters(invoiceDiscountEgp || '0'))),
    [invoiceDiscountEgp, subtotalPiasters]
  );
  const netBeforeTax = Math.max(0, subtotalPiasters - invoiceDiscountPiasters);
  const taxPiasters = settings.taxEnabled ? Math.round((netBeforeTax * settings.taxRatePercent) / 100) : 0;
  const totalPiasters = netBeforeTax + taxPiasters;

  // Sync Customer Display if enabled
  useEffect(() => {
    if (!settings.customerDisplayEnabled) return;
    void window.royalApi.hardware.updateCustomerDisplay({
      shopName: settings.shopName,
      items: cart.map((c) => ({
        name: c.serialUnit ? c.serialUnit.productName : c.product.name,
        qty: c.qty,
        lineTotalFormatted: formatEgp(c.unitPricePiasters * c.qty - c.discountPiasters),
        isUsed: c.serialUnit?.isUsed,
      })),
      subtotalFormatted: formatEgp(subtotalPiasters),
      discountFormatted: formatEgp(invoiceDiscountPiasters),
      totalFormatted: formatEgp(totalPiasters),
      statusMessage: cart.length ? 'قيد التسجيل' : 'أهلاً بكم في Royal System',
    });
  }, [cart, subtotalPiasters, invoiceDiscountPiasters, totalPiasters, settings]);

  const addProductToCart = async (product: Product, specificSerial?: SerialUnit) => {
    const today = new Date().toISOString().slice(0, 10);
    if (!specificSerial && product.trackExpiry && product.nearestExpiry && product.nearestExpiry < today) {
      showNotice('error', `تحذير: الصنف "${product.name}" منتهي الصلاحية (${product.nearestExpiry}) ولا يمكن بيعه!`);
      return;
    }

    if (specificSerial) {
      const exists = cart.some((c) => c.serialUnit?.id === specificSerial.id);
      if (exists) {
        showNotice('error', 'هذا الجهاز مضاف بالفعل للفاتورة');
        return;
      }
      setCart((prev) => [
        ...prev,
        {
          key: `su-${specificSerial.id}`,
          product,
          serialUnit: specificSerial,
          qty: 1,
          unitPricePiasters: specificSerial.sellPricePiasters || product.sellPricePiasters,
          discountPiasters: 0,
        },
      ]);
      return;
    }

    if (product.isSerialized) {
      const units = await window.royalApi.inventory.listSerialUnits({ productId: product.id, onlyInStock: true });
      if (units.length === 0) {
        showNotice('error', `لا توجد وحدات بسيريال متاحة من "${product.name}"`);
        return;
      }
      if (units.length === 1) {
        await addProductToCart(product, units[0]);
      } else {
        setAvailableSerials(units);
        setSerialPickerProduct(product);
      }
      return;
    }

    const stockQty = product.stockQty ?? 0;
    const existing = cart.find((c) => c.product.id === product.id && !c.serialUnit);
    const nextQty = (existing?.qty ?? 0) + 1;
    if (nextQty > stockQty) {
      showNotice('error', `الصنف "${product.name}" ${stockQty === 0 ? 'نافد من المخزون' : `المتاح منه ${stockQty} فقط`}`);
      return;
    }

    if (existing) {
      setCart((prev) => prev.map((c) => (c.key === existing.key ? { ...c, qty: c.qty + 1 } : c)));
    } else {
      setCart((prev) => [
        ...prev,
        {
          key: `p-${product.id}`,
          product,
          qty: 1,
          unitPricePiasters: product.sellPricePiasters,
          discountPiasters: 0,
        },
      ]);
    }
  };

  const handleBarcodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = search.trim();
    if (!code) return;
    const res = await window.royalApi.inventory.scanCode(code);
    if (res.kind === 'serial_unit' && res.serialUnit) {
      const prod: Product = res.product ?? {
        id: res.serialUnit.productId ?? 0,
        name: res.serialUnit.productName,
        barcode: res.serialUnit.barcode,
        category: 'أجهزة',
        sellPricePiasters: res.serialUnit.sellPricePiasters,
        costPiasters: res.serialUnit.costPiasters,
        minStock: 1,
        isSerialized: true,
        trackExpiry: false,
        flavor: null,
        nicotine: null,
        volume: null,
        resistance: null,
        color: res.serialUnit.color,
        etaCode: null,
        isActive: true,
        createdAt: res.serialUnit.createdAt,
        updatedAt: res.serialUnit.updatedAt,
      };
      await addProductToCart(prod, res.serialUnit);
      setSearch('');
      return;
    }
    if (res.kind === 'product' && res.product) {
      await addProductToCart(res.product);
      setSearch('');
      return;
    }
    if (products.length === 1) {
      await addProductToCart(products[0]);
      setSearch('');
    } else if (products.length === 0) {
      showNotice('error', `لم يتم العثور على صنف بالباركود أو الاسم "${code}"`);
    }
  };

  const handleProceedToPayment = () => {
    if (cart.length === 0) {
      showNotice('error', 'أضف صنفاً واحداً على الأقل قبل الدفع');
      return;
    }
    if (settings.requireAge18Confirm && !ageVerified) {
      showNotice('error', 'يرجى تأكيد أن عمر المشتري +18 عاماً قبل إتمام البيع');
      return;
    }

    // Check cashier discount limit
    const gross = cart.reduce((s, c) => s + c.unitPricePiasters * c.qty, 0);
    const totalDisc = cart.reduce((s, c) => s + c.discountPiasters, 0) + invoiceDiscountPiasters;
    const pct = gross > 0 ? (totalDisc / gross) * 100 : 0;
    if (user.role !== 'manager' && pct > user.maxDiscountPercent + 0.01 && !managerPinForSale) {
      setManagerPinModalOpen(true);
      return;
    }
    setPaymentOpen(true);
  };

  const handleHoldInvoice = async () => {
    if (cart.length === 0) return;
    try {
      await window.royalApi.sales.createOrComplete({
        partyId: selectedCustomer?.id ?? null,
        lines: cart.map((c) => ({
          productId: c.product.id,
          serialUnitId: c.serialUnit?.id ?? null,
          qty: c.qty,
          unitPricePiasters: c.unitPricePiasters,
          discountPiasters: c.discountPiasters,
        })),
        invoiceDiscountPiasters,
        payments: [],
        holdOnly: true,
        heldSaleIdToReplace: editingHeldId,
      });
      setCart([]);
      setInvoiceDiscountEgp('');
      setSelectedCustomer(null);
      setEditingHeldId(null);
      setAgeVerified(false);
      showNotice('info', 'تم تعليق الفاتورة بنجاح — يمكنك استرجاعها بـ F5');
      void loadData();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'فشل تعليق الفاتورة');
    }
  };

  const handleRecallHeld = async (held: Sale) => {
    const items: CartItem[] = [];
    for (const l of held.lines) {
      const p = await window.royalApi.inventory.getProductById(l.productId);
      if (!p) continue;
      items.push({
        key: l.serialUnitId ? `su-${l.serialUnitId}` : `p-${p.id}`,
        product: p,
        qty: l.qty,
        unitPricePiasters: l.unitPricePiasters,
        discountPiasters: l.discountPiasters,
      });
    }
    setCart(items);
    setEditingHeldId(held.id);
    if (held.partyId) {
      setSelectedCustomer(customers.find((c) => c.id === held.partyId) ?? null);
    }
    setHeldModalOpen(false);
  };

  // Global keyboard shortcuts (F2, F4, F5, F6, F8, F9)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === 'F4') {
        e.preventDefault();
        void handleHoldInvoice();
      } else if (e.key === 'F5') {
        e.preventDefault();
        setHeldModalOpen(true);
      } else if (e.key === 'F6') {
        e.preventDefault();
        onGoToReturns();
      } else if (e.key === 'F8') {
        e.preventDefault();
        if (user.role === 'manager') {
          void window.royalApi.hardware.kickDrawer().then((r) => showNotice('info', r.message));
        } else {
          setDrawerModalOpen(true);
        }
      } else if (e.key === 'F9') {
        e.preventDefault();
        handleProceedToPayment();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const getProductStatus = (p: Product): { label: string; badgeClass: string } => {
    const today = new Date().toISOString().slice(0, 10);
    const qty = p.stockQty ?? 0;
    if (p.trackExpiry && p.nearestExpiry && p.nearestExpiry < today) {
      return { label: 'منتهي الصلاحية', badgeClass: 'bg-[#C8645A]/20 text-[#C8645A] border-[#C8645A]/45' };
    }
    if (qty <= 0 && (p.usedAvailableCount ?? 0) === 0) {
      return { label: 'نافد', badgeClass: 'bg-[#C8645A]/20 text-[#C8645A] border-[#C8645A]/45' };
    }
    if (qty <= p.minStock) {
      return { label: `منخفض (${qty})`, badgeClass: 'bg-[#E0A55A]/20 text-[#E0A55A] border-[#E0A55A]/45' };
    }
    return { label: `متاح (${qty})`, badgeClass: 'bg-[#6FBF92]/20 text-[#6FBF92] border-[#6FBF92]/45' };
  };

  return (
    <div className="h-full grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-0">
      {/* Right 7 cols: Barcode Search + Categories + Products Grid + Quick Shortcuts */}
      <div className="lg:col-span-7 flex flex-col gap-3 min-h-0">
        {banner && (
          <div
            className={`px-4 py-2.5 rounded-xl text-sm font-semibold flex items-center gap-2 ${
              banner.type === 'error'
                ? 'bg-[#C8645A]/20 border border-[#C8645A]/50 text-[#C8645A]'
                : 'bg-[#6FBF92]/20 border border-[#6FBF92]/50 text-[#6FBF92]'
            }`}
          >
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{banner.text}</span>
          </div>
        )}

        {/* Always-ready Barcode & Search Bar */}
        <form onSubmit={handleBarcodeSubmit} className="relative">
          <Barcode className="w-5 h-5 text-[#C9A66B] absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="امسح الباركود أو السيريال أو ابحث باسم المنتج... [F2]"
            className="w-full h-13 bg-[#1F1C18] border border-[#C9A66B]/35 rounded-xl pr-12 pl-20 text-[#EFE7DA] placeholder:text-[#EFE7DA]/40 focus:outline-none focus:border-[#E0A55A]"
          />
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs px-2.5 py-1 rounded-lg bg-[#0E0D0C] text-[#C9A66B] border border-[#C9A66B]/25">
            F2
          </span>
        </form>

        {/* Category Filter Tabs */}
        <div className="flex gap-2 overflow-x-auto pb-1 shrink-0">
          {['الكل', ...PRODUCT_CATEGORIES, 'مستعمل'].map((cat) => (
            <button
              key={cat}
              onClick={() => setCategory(cat)}
              className={`px-4 min-h-[44px] rounded-xl text-sm font-bold whitespace-nowrap transition-all cursor-pointer ${
                category === cat
                  ? 'bg-[#C9A66B] text-[#0E0D0C]'
                  : 'bg-[#1F1C18] text-[#EFE7DA]/75 border border-[#C9A66B]/15 hover:border-[#C9A66B]/45'
              }`}
            >
              {cat}
              {cat === 'مستعمل' && usedUnits.length > 0 && (
                <span className="mr-1.5 px-1.5 py-0.5 rounded-full text-[10px] bg-[#0E0D0C]/30">{usedUnits.length}</span>
              )}
            </button>
          ))}
        </div>

        {/* Product Grid */}
        <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 content-start pl-1">
          {category === 'مستعمل'
            ? usedUnits.map((su) => (
                <button
                  key={`used-${su.id}`}
                  onClick={() =>
                    void addProductToCart(
                      {
                        id: su.productId ?? 0,
                        name: su.productName,
                        barcode: su.barcode,
                        category: 'أجهزة',
                        sellPricePiasters: su.sellPricePiasters,
                        costPiasters: su.costPiasters,
                        minStock: 1,
                        isSerialized: true,
                        trackExpiry: false,
                        flavor: null,
                        nicotine: null,
                        volume: null,
                        resistance: null,
                        color: su.color,
                        etaCode: null,
                        isActive: true,
                        createdAt: su.createdAt,
                        updatedAt: su.updatedAt,
                      },
                      su
                    )
                  }
                  className="leather-card rounded-2xl p-3.5 text-right flex flex-col justify-between gap-2 hover:border-[#C9A66B]/60 transition-all cursor-pointer"
                >
                  <div>
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#E0A55A]/20 text-[#E0A55A] border border-[#E0A55A]/45 font-bold">
                        مستعمل · {su.conditionRating}
                      </span>
                    </div>
                    <div className="font-semibold text-sm text-[#EFE7DA] line-clamp-2">{su.productName}</div>
                    <div className="text-[11px] text-[#EFE7DA]/55 mt-0.5">SN: {su.serialNumber}</div>
                  </div>
                  <div className="flex items-center justify-between pt-2 stitch-divider">
                    <span className="font-black text-[#C9A66B] text-base">{formatEgp(su.sellPricePiasters)}</span>
                    <span className="text-[10px] text-[#6FBF92]">ضمان {su.warrantyDays} يوم</span>
                  </div>
                </button>
              ))
            : products.map((p) => {
                const st = getProductStatus(p);
                const sub = [p.flavor, p.nicotine, p.volume, p.resistance, p.color].filter(Boolean).join(' · ') || p.category;
                return (
                  <button
                    key={p.id}
                    onClick={() => void addProductToCart(p)}
                    className="leather-card rounded-2xl p-3.5 text-right flex flex-col justify-between gap-2 hover:border-[#C9A66B]/60 transition-all cursor-pointer"
                  >
                    <div>
                      <div className="font-semibold text-sm text-[#EFE7DA] line-clamp-2">{p.name}</div>
                      <div className="text-[11px] text-[#EFE7DA]/55 mt-0.5 line-clamp-1">{sub}</div>
                    </div>
                    <div className="flex items-center justify-between pt-2 stitch-divider gap-1">
                      <span className="font-black text-[#EFE7DA] text-sm">{formatEgp(p.sellPricePiasters)}</span>
                      <span className={`text-[10px] px-2 py-0.5 rounded-full border font-semibold ${st.badgeClass}`}>
                        {st.label}
                      </span>
                    </div>
                  </button>
                );
              })}
        </div>

        {/* Bottom Quick Action Bar */}
        <div className="grid grid-cols-4 gap-2.5 shrink-0">
          <button onClick={() => void handleHoldInvoice()} className="brushed-btn rounded-xl px-3 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer">
            <PauseCircle className="w-4 h-4 text-[#C9A66B]" />
            <span>تعليق [F4]</span>
          </button>
          <button onClick={() => setHeldModalOpen(true)} className="brushed-btn rounded-xl px-3 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer">
            <ArchiveRestore className="w-4 h-4 text-[#C9A66B]" />
            <span>معلقة ({heldSales.length}) [F5]</span>
          </button>
          <button onClick={onGoToReturns} className="brushed-btn rounded-xl px-3 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer">
            <RotateCcw className="w-4 h-4 text-[#C9A66B]" />
            <span>مرتجع [F6]</span>
          </button>
          <button
            onClick={() => {
              if (user.role === 'manager') {
                void window.royalApi.hardware.kickDrawer().then((r) => showNotice('info', r.message));
              } else {
                setDrawerModalOpen(true);
              }
            }}
            className="brushed-btn rounded-xl px-3 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Unlock className="w-4 h-4 text-[#C9A66B]" />
            <span>فتح الدرج [F8]</span>
          </button>
        </div>
      </div>

      {/* Left 5 cols: Current Cart / Invoice */}
      <div className="lg:col-span-5 leather-card rounded-2xl p-4 flex flex-col min-h-0">
        {/* Invoice Header + Customer Picker */}
        <div className="flex items-center justify-between pb-3">
          <div>
            <h2 className="text-base font-bold text-[#EFE7DA]">
              {editingHeldId ? 'فاتورة مسترجعة' : 'الفاتورة الحالية'}
            </h2>
            <span className="text-xs text-[#EFE7DA]/55">{cart.length} أصناف</span>
          </div>
          <button
            onClick={() => setCustomerModalOpen(true)}
            className="brushed-btn px-3.5 rounded-xl text-xs font-bold flex items-center gap-2 text-[#EFE7DA] cursor-pointer"
          >
            <Users className="w-4 h-4 text-[#C9A66B]" />
            <span>{selectedCustomer ? selectedCustomer.name : 'عميل نقدي'}</span>
          </button>
        </div>

        <div className="stitch-divider" />

        {/* Cart Lines */}
        <div className="flex-1 min-h-0 overflow-y-auto py-3 space-y-2.5">
          {cart.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-[#EFE7DA]/35 py-12">
              <Search className="w-10 h-10 mb-2 opacity-50" />
              <p className="text-sm">امسح باركود الصنف أو اضغط عليه لإضافته</p>
            </div>
          ) : (
            cart.map((item) => (
              <div
                key={item.key}
                className="bg-[#141210] border border-[#C9A66B]/15 rounded-xl p-3 flex items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-sm text-[#EFE7DA] truncate">
                    {item.serialUnit ? item.serialUnit.productName : item.product.name}
                    {item.serialUnit?.isUsed && (
                      <span className="mr-1.5 text-[10px] px-1.5 py-0.5 rounded bg-[#E0A55A]/20 text-[#E0A55A]">
                        مستعمل · {item.serialUnit.conditionRating}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[#EFE7DA]/55 mt-0.5">
                    {formatEgp(item.unitPricePiasters)} للوحدة
                    {item.serialUnit && <span className="mr-2 text-[#C9A66B]">SN: {item.serialUnit.serialNumber}</span>}
                  </div>
                </div>

                {/* Qty Stepper */}
                <div className="flex items-center gap-1.5">
                  <button
                    disabled={Boolean(item.serialUnit)}
                    onClick={() =>
                      setCart((prev) =>
                        prev
                          .map((c) => (c.key === item.key ? { ...c, qty: c.qty - 1 } : c))
                          .filter((c) => c.qty > 0)
                      )
                    }
                    className="w-9 h-9 rounded-lg bg-[#1F1C18] border border-white/10 font-bold text-lg hover:border-[#C9A66B] disabled:opacity-40 cursor-pointer"
                  >
                    -
                  </button>
                  <span className="w-8 text-center font-bold text-sm">{item.qty}</span>
                  <button
                    disabled={Boolean(item.serialUnit)}
                    onClick={() => {
                      const max = item.product.stockQty ?? 0;
                      if (item.qty + 1 > max) {
                        showNotice('error', `المتاح في المخزون ${max} فقط`);
                        return;
                      }
                      setCart((prev) => prev.map((c) => (c.key === item.key ? { ...c, qty: c.qty + 1 } : c)));
                    }}
                    className="w-9 h-9 rounded-lg bg-[#1F1C18] border border-white/10 font-bold text-lg hover:border-[#C9A66B] disabled:opacity-40 cursor-pointer"
                  >
                    +
                  </button>
                </div>

                <div className="text-left min-w-[72px]">
                  <div className="font-bold text-sm text-[#EFE7DA]">
                    {formatEgp(item.unitPricePiasters * item.qty - item.discountPiasters, false)}
                  </div>
                </div>

                <button
                  onClick={() => setCart((prev) => prev.filter((c) => c.key !== item.key))}
                  className="p-2 text-[#C8645A]/80 hover:text-[#C8645A] cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))
          )}
        </div>

        <div className="stitch-divider pt-3 space-y-2.5">
          {/* Discount Input */}
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="text-[#EFE7DA]/70">المجموع الفرعي</span>
            <span className="font-bold">{formatEgp(subtotalPiasters)}</span>
          </div>

          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="text-[#EFE7DA]/70">الخصم (ج.م)</span>
            <input
              type="number"
              min="0"
              value={invoiceDiscountEgp}
              onChange={(e) => {
                setInvoiceDiscountEgp(e.target.value);
                setManagerPinForSale(undefined);
              }}
              placeholder="0"
              className="w-28 bg-[#0E0D0C] border border-[#C9A66B]/30 rounded-lg px-3 py-1.5 text-left text-sm font-bold text-[#E0A55A] focus:outline-none focus:border-[#C9A66B]"
            />
          </div>

          {settings.taxEnabled && (
            <div className="flex items-center justify-between text-sm">
              <span className="text-[#EFE7DA]/70">ضريبة القيمة المضافة ({settings.taxRatePercent}%)</span>
              <span className="font-bold">{formatEgp(taxPiasters)}</span>
            </div>
          )}

          {/* +18 Age Confirmation (M-06) */}
          {settings.requireAge18Confirm && (
            <label className="flex items-center gap-2.5 p-2.5 rounded-xl bg-[#141210] border border-[#C9A66B]/20 cursor-pointer">
              <input
                type="checkbox"
                checked={ageVerified}
                onChange={(e) => setAgeVerified(e.target.checked)}
                className="w-5 h-5 accent-[#C9A66B]"
              />
              <CheckSquare className="w-4 h-4 text-[#C9A66B]" />
              <span className="text-xs font-semibold">تم التحقق أن عمر المشتري +18 عاماً</span>
            </label>
          )}

          {/* LARGEST ELEMENT: TOTAL */}
          <div className="flex items-baseline justify-between pt-2">
            <span className="text-lg font-bold text-[#EFE7DA]">الإجمالي</span>
            <span className="text-4xl font-black text-[#C9A66B] tracking-tight">{formatEgp(totalPiasters)}</span>
          </div>

          {/* Primary Champagne Gold CTA */}
          <button
            onClick={handleProceedToPayment}
            disabled={cart.length === 0}
            className="gold-cta w-full rounded-xl py-4 text-lg flex items-center justify-center gap-2 cursor-pointer"
          >
            <span>الدفع وإنهاء الفاتورة</span>
            <span className="text-xs px-2 py-0.5 rounded bg-black/20">F9</span>
          </button>
        </div>
      </div>

      {/* Payment Modal */}
      <PaymentModal
        open={paymentOpen}
        onClose={() => setPaymentOpen(false)}
        totalPiasters={totalPiasters}
        subtotalPiasters={subtotalPiasters}
        discountPiasters={invoiceDiscountPiasters}
        taxPiasters={taxPiasters}
        lines={cart.map((c) => ({
          productId: c.product.id,
          name: c.serialUnit ? c.serialUnit.productName : c.product.name,
          qty: c.qty,
          unitPricePiasters: c.unitPricePiasters,
          discountPiasters: c.discountPiasters,
          serialNumber: c.serialUnit?.serialNumber,
          isUsed: c.serialUnit?.isUsed,
        }))}
        selectedCustomer={selectedCustomer}
        cashierName={user.name}
        settings={settings}
        onConfirmPayment={async (payments) => {
          const sale = await window.royalApi.sales.createOrComplete({
            partyId: selectedCustomer?.id ?? null,
            lines: cart.map((c) => ({
              productId: c.product.id,
              serialUnitId: c.serialUnit?.id ?? null,
              qty: c.qty,
              unitPricePiasters: c.unitPricePiasters,
              discountPiasters: c.discountPiasters,
            })),
            invoiceDiscountPiasters,
            payments,
            ageVerified,
            heldSaleIdToReplace: editingHeldId,
            managerPin: managerPinForSale,
          });
          setCart([]);
          setInvoiceDiscountEgp('');
          setSelectedCustomer(null);
          setEditingHeldId(null);
          setAgeVerified(false);
          setManagerPinForSale(undefined);
          void loadData();
          return sale;
        }}
      />

      {/* Serial Unit Picker Modal */}
      {serialPickerProduct && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="leather-card rounded-2xl w-full max-w-lg p-5">
            <h3 className="text-lg font-bold mb-3">اختر سيريال الجهاز: {serialPickerProduct.name}</h3>
            <div className="max-h-72 overflow-y-auto space-y-2">
              {availableSerials.map((su) => (
                <button
                  key={su.id}
                  onClick={() => {
                    void addProductToCart(serialPickerProduct, su);
                    setSerialPickerProduct(null);
                  }}
                  className="w-full brushed-btn rounded-xl px-4 py-3 flex items-center justify-between text-sm cursor-pointer"
                >
                  <div>
                    <span className="font-bold text-[#C9A66B]">{su.serialNumber}</span>
                    {su.isUsed && <span className="mr-2 text-xs text-[#E0A55A]">(مستعمل · {su.conditionRating})</span>}
                  </div>
                  <span className="font-bold">{formatEgp(su.sellPricePiasters)}</span>
                </button>
              ))}
            </div>
            <button onClick={() => setSerialPickerProduct(null)} className="brushed-btn w-full mt-4 rounded-xl">
              إغلاق
            </button>
          </div>
        </div>
      )}

      {/* Held Invoices Modal */}
      {heldModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="leather-card rounded-2xl w-full max-w-lg p-5">
            <div className="flex items-center gap-2 mb-4">
              <FolderClock className="w-5 h-5 text-[#C9A66B]" />
              <h3 className="text-lg font-bold">الفواتير المعلقة</h3>
            </div>
            <div className="max-h-80 overflow-y-auto space-y-2">
              {heldSales.length === 0 ? (
                <p className="text-center text-sm text-[#EFE7DA]/50 py-8">لا توجد فواتير معلقة حالياً</p>
              ) : (
                heldSales.map((h) => (
                  <div key={h.id} className="bg-[#141210] border border-[#C9A66B]/20 rounded-xl p-3 flex items-center justify-between">
                    <div>
                      <div className="font-bold text-sm">{h.invoiceNumber} — {h.partyName || 'عميل نقدي'}</div>
                      <div className="text-xs text-[#EFE7DA]/60">{h.lines.length} أصناف · {formatEgp(h.totalPiasters)}</div>
                    </div>
                    <div className="flex gap-2">
                      <button onClick={() => void handleRecallHeld(h)} className="gold-cta px-4 rounded-xl text-xs cursor-pointer">
                        استرجاع
                      </button>
                      <button
                        onClick={() => void window.royalApi.sales.deleteHeld(h.id).then(loadData)}
                        className="brushed-btn px-3 rounded-xl text-xs text-[#C8645A] cursor-pointer"
                      >
                        حذف
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
            <button onClick={() => setHeldModalOpen(false)} className="brushed-btn w-full mt-4 rounded-xl">
              إغلاق
            </button>
          </div>
        </div>
      )}

      {/* Customer Picker & Quick Add Modal */}
      {customerModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="leather-card rounded-2xl w-full max-w-lg p-5 space-y-4">
            <h3 className="text-lg font-bold">اختيار العميل</h3>
            <div className="max-h-56 overflow-y-auto space-y-2">
              <button
                onClick={() => {
                  setSelectedCustomer(null);
                  setCustomerModalOpen(false);
                }}
                className="w-full brushed-btn rounded-xl px-4 text-right text-sm cursor-pointer"
              >
                عميل نقدي (بدون تسجيل)
              </button>
              {customers.map((c) => (
                <button
                  key={c.id}
                  onClick={() => {
                    setSelectedCustomer(c);
                    setCustomerModalOpen(false);
                  }}
                  className="w-full brushed-btn rounded-xl px-4 flex items-center justify-between text-sm cursor-pointer"
                >
                  <span>{c.name} · {c.phone}</span>
                  {c.balancePiasters > 0 && <span className="text-xs text-[#E0A55A]">عليه: {formatEgp(c.balancePiasters)}</span>}
                </button>
              ))}
            </div>
            <div className="stitch-divider pt-3 space-y-2">
              <div className="text-xs font-bold text-[#C9A66B] flex items-center gap-1.5">
                <UserPlus className="w-4 h-4" />
                إضافة عميل سريع
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={newCustName}
                  onChange={(e) => setNewCustName(e.target.value)}
                  placeholder="اسم العميل"
                  className="bg-[#0E0D0C] border border-[#C9A66B]/30 rounded-xl px-3 py-2 text-sm"
                />
                <input
                  value={newCustPhone}
                  onChange={(e) => setNewCustPhone(e.target.value)}
                  placeholder="رقم الهاتف"
                  className="bg-[#0E0D0C] border border-[#C9A66B]/30 rounded-xl px-3 py-2 text-sm"
                />
              </div>
              <button
                onClick={async () => {
                  if (!newCustName.trim()) return;
                  const created = await window.royalApi.parties.upsert({
                    type: 'customer',
                    name: newCustName,
                    phone: newCustPhone || '01000000000',
                  });
                  setSelectedCustomer(created);
                  setNewCustName('');
                  setNewCustPhone('');
                  setCustomerModalOpen(false);
                  void loadData();
                }}
                className="gold-cta w-full rounded-xl text-sm cursor-pointer"
              >
                حفظ واختيار العميل
              </button>
            </div>
            <button onClick={() => setCustomerModalOpen(false)} className="brushed-btn w-full rounded-xl text-sm">
              إغلاق
            </button>
          </div>
        </div>
      )}

      {/* No-sale Cash Drawer Reason Modal (for Cashier) */}
      {drawerModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="leather-card rounded-2xl w-full max-w-md p-5 space-y-4">
            <h3 className="text-lg font-bold">فتح الدرج بدون عملية بيع</h3>
            <p className="text-xs text-[#EFE7DA]/70">يُسجّل السبب تلقائياً في سجل المراجعة باسمك.</p>
            <input
              autoFocus
              value={drawerReason}
              onChange={(e) => setDrawerReason(e.target.value)}
              placeholder="مثال: فكة عملات / تسليم عهدة..."
              className="w-full bg-[#0E0D0C] border border-[#C9A66B]/30 rounded-xl px-4 py-3 text-sm"
            />
            <div className="flex gap-2">
              <button
                onClick={async () => {
                  try {
                    const res = await window.royalApi.shifts.openDrawerNoSale(drawerReason);
                    setDrawerReason('');
                    setDrawerModalOpen(false);
                    showNotice('info', res.message);
                  } catch (err) {
                    showNotice('error', err instanceof Error ? err.message : 'يرجى كتابة السبب');
                  }
                }}
                className="gold-cta flex-1 rounded-xl text-sm cursor-pointer"
              >
                فتح الدرج
              </button>
              <button onClick={() => setDrawerModalOpen(false)} className="brushed-btn px-4 rounded-xl text-sm">
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manager Override Modal for Cashier High Discount */}
      <ManagerPinModal
        open={managerPinModalOpen}
        title="موافقة المدير على الخصم"
        description={`الخصم يتجاوز الحد المسموح للكاشير (${user.maxDiscountPercent}%). أدخل رمز المدير للاعتماد.`}
        onClose={() => setManagerPinModalOpen(false)}
        onApproved={(_mgr, pin) => {
          setManagerPinForSale(pin);
          setManagerPinModalOpen(false);
          setPaymentOpen(true);
        }}
      />
    </div>
  );
};
