import React, { useCallback, useEffect, useState } from 'react';
import {
  Barcode,
  CheckCircle2,
  DatabaseBackup,
  FolderOpen,
  Monitor,
  Printer,
  ShieldAlert,
  Store,
  Unlock,
  UserPlus,
  Users,
} from 'lucide-react';
import { ROLE_LABELS } from '../../shared/permissions';
import type { AppSettings, AuditLogEntry, User, UserRole } from '../../shared/types';
import { buildBarcodeLabelsHtml, buildSaleReceiptHtml } from '../utils/receiptHtml';

interface SettingsScreenProps {
  user: User;
  settings: AppSettings;
  onSettingsUpdated: (next: AppSettings) => void;
}

type SettingsTab = 'shop' | 'users' | 'backup' | 'hardware' | 'audit';

export const SettingsScreen: React.FC<SettingsScreenProps> = ({ user, settings, onSettingsUpdated }) => {
  const [tab, setTab] = useState<SettingsTab>('shop');
  const [form, setForm] = useState<AppSettings>(settings);
  const [users, setUsers] = useState<User[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [backups, setBackups] = useState<Array<{ fileName: string; filePath: string; sizeBytes: number; modifiedAt: string }>>([]);
  const [printers, setPrinters] = useState<Array<{ name: string; displayName: string; isDefault: boolean }>>([]);
  const [notice, setNotice] = useState('');

  // New user form
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('cashier');
  const [newPin, setNewPin] = useState('');
  const [newMaxDisc, setNewMaxDisc] = useState('10');

  // Hardware test barcode
  const [testBarcodeInput, setTestBarcodeInput] = useState('');
  const [lastScanned, setLastScanned] = useState('');

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 5000);
  };

  const loadExtra = useCallback(async () => {
    const [uList, logs, bks, prs] = await Promise.all([
      window.royalApi.auth.listAllUsers(),
      window.royalApi.auth.listAuditLogs(150),
      window.royalApi.backup.list(),
      window.royalApi.hardware.listPrinters(),
    ]);
    setUsers(uList);
    setAuditLogs(logs);
    setBackups(bks);
    setPrinters(prs);
  }, []);

  useEffect(() => {
    setForm(settings);
    void loadExtra();
  }, [settings, loadExtra]);

  const saveSettings = async () => {
    const updated = await window.royalApi.settings.update(form);
    onSettingsUpdated(updated);
    flash('تم حفظ الإعدادات بنجاح');
  };

  return (
    <div className="h-full flex flex-col gap-4 min-h-0">
      <div className="flex flex-wrap gap-2 shrink-0">
        {(
          [
            ['shop', 'المحل والإيصال', <Store className="w-4 h-4" key="i" />],
            ['users', 'المستخدمون والصلاحيات', <Users className="w-4 h-4" key="i" />],
            ['backup', 'النسخ الاحتياطي', <DatabaseBackup className="w-4 h-4" key="i" />],
            ['hardware', 'اختبار الأجهزة', <Printer className="w-4 h-4" key="i" />],
            ['audit', 'سجل المراجعة', <ShieldAlert className="w-4 h-4" key="i" />],
          ] as const
        ).map(([id, lbl, icon]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`px-4 min-h-[48px] rounded-xl text-sm font-bold flex items-center gap-2 cursor-pointer ${
              tab === id ? 'bg-[#C9A66B] text-[#0E0D0C]' : 'brushed-btn text-[#EFE7DA]'
            }`}
          >
            {icon}
            <span>{lbl}</span>
          </button>
        ))}
      </div>

      {notice && (
        <div className="px-4 py-2.5 rounded-xl bg-[#6FBF92]/20 border border-[#6FBF92]/45 text-[#6FBF92] text-sm font-semibold flex items-center gap-2 shrink-0">
          <CheckCircle2 className="w-4 h-4" />
          <span>{notice}</span>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto">
        {/* SHOP & RECEIPT SETTINGS */}
        {tab === 'shop' && (
          <div className="leather-card rounded-2xl p-6 max-w-4xl space-y-4">
            <h3 className="font-bold text-lg text-[#C9A66B]">إعدادات المحل والضريبة والإيصال</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">اسم المحل</label>
                <input value={form.shopName} onChange={(e) => setForm({ ...form, shopName: e.target.value })} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm" />
              </div>
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">العنوان</label>
                <input value={form.shopAddress} onChange={(e) => setForm({ ...form, shopAddress: e.target.value })} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm" />
              </div>
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">رقم الهاتف</label>
                <input value={form.shopPhone} onChange={(e) => setForm({ ...form, shopPhone: e.target.value })} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm" />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">مقاس ورق الإيصال</label>
                <select value={form.receiptWidth} onChange={(e) => setForm({ ...form, receiptWidth: e.target.value as '80mm' | '58mm' })} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm">
                  <option value="80mm">80mm حراري</option>
                  <option value="58mm">58mm حراري</option>
                </select>
              </div>
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">نسبة الضريبة (%)</label>
                <input type="number" value={form.taxRatePercent} onChange={(e) => setForm({ ...form, taxRatePercent: Number(e.target.value) })} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm" />
              </div>
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">تغيير شعار المحل</label>
                <label className="brushed-btn rounded-xl px-3 flex items-center justify-center text-xs cursor-pointer">
                  <span>{form.shopLogoDataUrl ? 'تغيير الشعار المرفوع' : 'رفع شعار (PNG/JPG)'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const r = new FileReader();
                      r.onload = () => typeof r.result === 'string' && setForm({ ...form, shopLogoDataUrl: r.result });
                      r.readAsDataURL(f);
                    }}
                  />
                </label>
              </div>
            </div>

            <div>
              <label className="text-xs text-[#EFE7DA]/65 block mb-1">سياسة الاستبدال والضمان أسفل الإيصال</label>
              <textarea rows={2} value={form.receiptPolicy} onChange={(e) => setForm({ ...form, receiptPolicy: e.target.value })} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2 text-sm" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <label className="flex items-center gap-2 bg-[#141210] p-3 rounded-xl cursor-pointer">
                <input type="checkbox" checked={form.taxEnabled} onChange={(e) => setForm({ ...form, taxEnabled: e.target.checked })} className="w-4 h-4 accent-[#C9A66B]" />
                <span>تفعيل ضريبة القيمة المضافة على الفاتورة</span>
              </label>
              <label className="flex items-center gap-2 bg-[#141210] p-3 rounded-xl cursor-pointer">
                <input type="checkbox" checked={form.requireAge18Confirm} onChange={(e) => setForm({ ...form, requireAge18Confirm: e.target.checked })} className="w-4 h-4 accent-[#C9A66B]" />
                <span>تنبيه تأكيد عمر المشتري (+18)</span>
              </label>
              <label className="flex items-center gap-2 bg-[#141210] p-3 rounded-xl cursor-pointer">
                <input type="checkbox" checked={form.blindShiftCount} onChange={(e) => setForm({ ...form, blindShiftCount: e.target.checked })} className="w-4 h-4 accent-[#C9A66B]" />
                <span>تفعيل العدّ الأعمى عند إغلاق الوردية</span>
              </label>
            </div>

            <button onClick={() => void saveSettings()} className="gold-cta px-8 rounded-xl text-sm cursor-pointer">
              حفظ الإعدادات
            </button>
          </div>
        )}

        {/* USERS & PERMISSIONS */}
        {tab === 'users' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 leather-card rounded-2xl p-5 space-y-3">
              <h3 className="font-bold text-base text-[#C9A66B]">الموظفون المسجلون</h3>
              {users.map((u) => (
                <div key={u.id} className="bg-[#141210] rounded-xl p-3 flex flex-wrap justify-between items-center gap-2">
                  <div>
                    <div className="font-bold text-sm">{u.name}</div>
                    <div className="text-xs text-[#EFE7DA]/60">
                      الدور: {ROLE_LABELS[u.role]} · أقصى خصم: {u.maxDiscountPercent}%
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={async () => {
                        await window.royalApi.auth.updateUser(u.id, { isActive: !u.isActive });
                        void loadExtra();
                      }}
                      disabled={u.id === user.id}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                        u.isActive ? 'bg-[#6FBF92]/20 text-[#6FBF92]' : 'bg-[#C8645A]/20 text-[#C8645A]'
                      }`}
                    >
                      {u.isActive ? 'نشط' : 'معطل'}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="lg:col-span-5 leather-card rounded-2xl p-5 space-y-3">
              <h3 className="font-bold text-base text-[#C9A66B] flex items-center gap-2">
                <UserPlus className="w-4 h-4" />
                إضافة موظف جديد
              </h3>
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="اسم الموظف" className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm" />
              <select value={newRole} onChange={(e) => setNewRole(e.target.value as UserRole)} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm">
                <option value="cashier">كاشير</option>
                <option value="storekeeper">أمين مخزن</option>
                <option value="manager">مدير / مالك</option>
              </select>
              <input type="password" inputMode="numeric" value={newPin} onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))} placeholder="رمز الدخول PIN (4-6 أرقام)" className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm" />
              <input type="number" value={newMaxDisc} onChange={(e) => setNewMaxDisc(e.target.value)} placeholder="أقصى نسبة خصم مسموحة (%)" className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm" />
              <button
                onClick={async () => {
                  try {
                    await window.royalApi.auth.createUser({
                      name: newName,
                      role: newRole,
                      pin: newPin,
                      maxDiscountPercent: Number(newMaxDisc || 0),
                    });
                    setNewName('');
                    setNewPin('');
                    flash('تم إنشاء المستخدم وحفظ رمزه مشفراً');
                    void loadExtra();
                  } catch (err) {
                    flash(err instanceof Error ? err.message : 'تعذر الإنشاء');
                  }
                }}
                className="gold-cta w-full rounded-xl text-sm cursor-pointer"
              >
                إضافة الموظف
              </button>
            </div>
          </div>
        )}

        {/* BACKUP & RESTORE */}
        {tab === 'backup' && (
          <div className="leather-card rounded-2xl p-6 max-w-4xl space-y-4">
            <h3 className="font-bold text-lg text-[#C9A66B]">النسخ الاحتياطي التلقائي والمشفّر والاستعادة</h3>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input type="checkbox" checked={form.autoBackupEnabled} onChange={(e) => setForm({ ...form, autoBackupEnabled: e.target.checked })} className="w-4 h-4 accent-[#C9A66B]" />
                <span>نسخ احتياطي تلقائي يومياً وعند إغلاق كل وردية</span>
              </label>
            </div>
            <div className="flex gap-2">
              <input
                readOnly
                value={form.backupFolderPath || 'المجلد الافتراضي داخل بيانات التطبيق (اختر قرصاً خارجياً للأمان)'}
                className="flex-1 bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-xs"
              />
              <button
                onClick={async () => {
                  const p = await window.royalApi.settings.chooseFolder();
                  if (p) {
                    const updated = await window.royalApi.settings.update({ backupFolderPath: p });
                    onSettingsUpdated(updated);
                    flash(`تم تحديد مسار النسخ: ${p}`);
                    void loadExtra();
                  }
                }}
                className="brushed-btn px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <FolderOpen className="w-4 h-4 text-[#C9A66B]" />
                <span>تغيير المسار (قرص خارجي)</span>
              </button>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <button
                onClick={async () => {
                  const res = await window.royalApi.backup.create();
                  flash(`تم إنشاء نسخة احتياطية مشفرة: ${res.filePath}`);
                  void loadExtra();
                }}
                className="gold-cta px-6 rounded-xl text-sm cursor-pointer"
              >
                أخذ نسخة احتياطية الآن
              </button>
              <button
                onClick={async () => {
                  const res = await window.royalApi.backup.restoreFromDialog();
                  if (res.restored) {
                    flash('تمت استعادة النسخة الاحتياطية بالكامل بنجاح! يفضّل إعادة تشغيل التطبيق.');
                    void loadExtra();
                  }
                }}
                className="brushed-btn px-6 rounded-xl text-sm text-[#E0A55A] cursor-pointer"
              >
                استعادة نسخة احتياطية (.rsbak)
              </button>
            </div>

            <div className="stitch-divider pt-4 space-y-2">
              <h4 className="text-xs font-bold text-[#EFE7DA]/70">النسخ المحفوظة في المسار</h4>
              {backups.map((b) => (
                <div key={b.filePath} className="bg-[#141210] rounded-xl p-3 flex justify-between text-xs">
                  <span className="font-semibold">{b.fileName}</span>
                  <span className="text-[#EFE7DA]/60">{Math.round(b.sizeBytes / 1024)} KB · {b.modifiedAt.slice(0, 16)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* HARDWARE DIAGNOSTICS (Page 16) */}
        {tab === 'hardware' && (
          <div className="leather-card rounded-2xl p-6 max-w-4xl space-y-5">
            <h3 className="font-bold text-lg text-[#C9A66B]">اختبار الأجهزة الخارجية والباركود</h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">طابعة الإيصالات الحرارية (80mm / 58mm)</label>
                <select value={form.printerName} onChange={(e) => setForm({ ...form, printerName: e.target.value })} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm">
                  <option value="">الطابعة الافتراضية / نافذة الطباعة</option>
                  {printers.map((p) => (
                    <option key={p.name} value={p.name}>{p.displayName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-[#EFE7DA]/65 block mb-1">طابعة ملصقات الباركود (اختياري)</label>
                <select value={form.labelPrinterName} onChange={(e) => setForm({ ...form, labelPrinterName: e.target.value })} className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm">
                  <option value="">نفس طابعة النظام</option>
                  {printers.map((p) => (
                    <option key={p.name} value={p.name}>{p.displayName}</option>
                  ))}
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={form.customerDisplayEnabled} onChange={(e) => setForm({ ...form, customerDisplayEnabled: e.target.checked })} className="w-4 h-4 accent-[#C9A66B]" />
              <span>تفعيل شاشة العميل الثانية تلقائياً أثناء البيع</span>
            </label>

            <button onClick={() => void saveSettings()} className="gold-cta px-6 rounded-xl text-sm cursor-pointer">
              حفظ إعدادات الطابعات
            </button>

            <div className="stitch-divider pt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="bg-[#141210] rounded-xl p-4 space-y-2">
                <div className="font-bold text-sm flex items-center gap-2"><Barcode className="w-4 h-4 text-[#C9A66B]" /> اختبار قارئ الباركود</div>
                <input
                  value={testBarcodeInput}
                  onChange={(e) => setTestBarcodeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      setLastScanned(testBarcodeInput);
                      setTestBarcodeInput('');
                    }
                  }}
                  placeholder="امسح أي باركود هنا..."
                  className="w-full bg-[#0E0D0C] border border-white/15 rounded-lg px-3 py-2 text-sm"
                />
                {lastScanned && <div className="text-xs text-[#6FBF92]">تمت قراءة الباركود بنجاح: {lastScanned}</div>}
              </div>

              <div className="bg-[#141210] rounded-xl p-4 flex flex-col justify-between gap-2">
                <div className="font-bold text-sm">اختبار الطباعة والدرج والشاشة</div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={async () => {
                      const sampleHtml = buildSaleReceiptHtml(
                        {
                          id: 1048,
                          invoiceNumber: 'RS-001048',
                          shiftId: 1,
                          userId: user.id,
                          userName: user.name,
                          partyId: null,
                          partyName: 'عميل تجريبي',
                          subtotalPiasters: 185000,
                          discountPiasters: 5000,
                          taxPiasters: 0,
                          totalPiasters: 180000,
                          status: 'completed',
                          ageVerified: true,
                          etaStatus: 'not_submitted',
                          etaUuid: null,
                          notes: null,
                          createdAt: new Date().toLocaleString('en-GB'),
                          lines: [
                            {
                              id: 1,
                              saleId: 1048,
                              productId: 1,
                              serialUnitId: null,
                              batchId: null,
                              productNameSnapshot: 'Aura Pod X (اختبار خط مدى)',
                              isUsedSnapshot: false,
                              conditionSnapshot: null,
                              qty: 1,
                              unitPricePiasters: 95000,
                              unitCostPiasters: 70000,
                              discountPiasters: 0,
                              lineTotalPiasters: 95000,
                              warrantyDays: 90,
                              warrantyEndsAt: null,
                              returnedQty: 0,
                            },
                          ],
                          payments: [],
                        },
                        form
                      );
                      const res = await window.royalApi.hardware.printHtml(sampleHtml, {
                        printerName: form.printerName || undefined,
                        widthMm: form.receiptWidth === '58mm' ? 58 : 80,
                      });
                      flash(res.ok ? 'تم إرسال إيصال الاختبار للطابعة' : res.error || 'تعذرت الطباعة');
                    }}
                    className="brushed-btn rounded-xl text-xs flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5 text-[#C9A66B]" />
                    إيصال تجريبي
                  </button>
                  <button
                    onClick={async () => {
                      const res = await window.royalApi.hardware.kickDrawer();
                      flash(res.message);
                    }}
                    className="brushed-btn rounded-xl text-xs flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Unlock className="w-3.5 h-3.5 text-[#C9A66B]" />
                    فتح الدرج
                  </button>
                  <button
                    onClick={async () => {
                      const html = buildBarcodeLabelsHtml(
                        [{ name: 'ملصق تجريبي Aura', barcode: '6220001001', pricePiasters: 95000, qty: 1 }],
                        form.shopName
                      );
                      await window.royalApi.hardware.printHtml(html, { printerName: form.labelPrinterName || undefined });
                    }}
                    className="brushed-btn rounded-xl text-xs flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Barcode className="w-3.5 h-3.5 text-[#C9A66B]" />
                    ملصق باركود
                  </button>
                  <button
                    onClick={async () => {
                      await window.royalApi.hardware.updateCustomerDisplay({
                        shopName: form.shopName,
                        items: [{ name: 'اختبار شاشة العميل — Aura Pod X', qty: 1, lineTotalFormatted: '950 ج.م' }],
                        subtotalFormatted: '950 ج.م',
                        discountFormatted: '0 ج.م',
                        totalFormatted: '950 ج.م',
                        statusMessage: 'اختبار اتصال الشاشة',
                      });
                      flash('تم فتح شاشة العميل');
                    }}
                    className="brushed-btn rounded-xl text-xs flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Monitor className="w-3.5 h-3.5 text-[#C9A66B]" />
                    شاشة العميل
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* IMMUTABLE AUDIT LOG */}
        {tab === 'audit' && (
          <div className="leather-card rounded-2xl p-5 space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-base text-[#C9A66B]">سجل المراجعة غير القابل للحذف</h3>
              <span className="text-xs text-[#EFE7DA]/55">يُسجّل كل خصم، إلغاء، مرتجع، تعديل سعر، وفتح درج</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-[#C9A66B] border-b border-white/10">
                  <tr>
                    <th className="py-2 text-right">الوقت</th>
                    <th className="py-2 text-right">الموظف</th>
                    <th className="py-2 text-right">العملية</th>
                    <th className="py-2 text-right">التفاصيل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {auditLogs.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2 whitespace-nowrap text-[#EFE7DA]/65">{l.createdAt}</td>
                      <td className="py-2 font-bold">{l.userName}</td>
                      <td className="py-2 text-[#E0A55A]">{l.action}</td>
                      <td className="py-2 font-mono text-[11px] text-[#EFE7DA]/75">{JSON.stringify(l.details)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
