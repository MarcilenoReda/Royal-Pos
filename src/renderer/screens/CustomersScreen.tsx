import React, { useCallback, useEffect, useState } from 'react';
import { Banknote, CheckCircle2, Plus, Search, ShieldCheck, Users } from 'lucide-react';
import { formatEgp, toPiasters } from '../../shared/currency';
import type { Party, PaymentMethod } from '../../shared/types';

export const CustomersScreen: React.FC = () => {
  const [customers, setCustomers] = useState<Party[]>([]);
  const [search, setSearch] = useState('');
  const [profile, setProfile] = useState<Awaited<ReturnType<typeof window.royalApi.parties.getCustomerProfile>> | null>(null);

  // Add customer modal
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [nationalId, setNationalId] = useState('');
  const [creditLimitEgp, setCreditLimitEgp] = useState('3000');

  // Settle debt
  const [collectEgp, setCollectEgp] = useState('');
  const [collectMethod, setCollectMethod] = useState<Exclude<PaymentMethod, 'credit'>>('cash');
  const [notice, setNotice] = useState('');

  const loadCustomers = useCallback(async () => {
    const list = await window.royalApi.parties.list('customer', search);
    setCustomers(list);
  }, [search]);

  useEffect(() => {
    void loadCustomers();
  }, [loadCustomers]);

  const openProfile = async (id: number) => {
    const p = await window.royalApi.parties.getCustomerProfile(id);
    setProfile(p);
  };

  return (
    <div className="h-full grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-0">
      {/* Customer List */}
      <div className="lg:col-span-5 leather-card rounded-2xl p-4 flex flex-col gap-3 min-h-0">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#C9A66B] absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث بالاسم أو الهاتف..."
              className="w-full h-11 bg-[#0E0D0C] border border-[#C9A66B]/25 rounded-xl pr-9 pl-3 text-sm"
            />
          </div>
          <button onClick={() => setAddOpen(true)} className="gold-cta px-4 rounded-xl text-xs flex items-center gap-1 cursor-pointer">
            <Plus className="w-4 h-4" />
            <span>عميل</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-2">
          {customers.map((c) => (
            <button
              key={c.id}
              onClick={() => void openProfile(c.id)}
              className={`w-full text-right rounded-xl p-3 border transition-all cursor-pointer ${
                profile?.party.id === c.id
                  ? 'bg-[#8A5A36]/35 border-[#C9A66B]'
                  : 'bg-[#141210] border-white/10 hover:border-[#C9A66B]/40'
              }`}
            >
              <div className="flex justify-between items-center">
                <span className="font-bold text-sm">{c.name}</span>
                {c.balancePiasters > 0 ? (
                  <span className="text-xs px-2 py-0.5 rounded-full bg-[#E0A55A]/20 text-[#E0A55A] font-bold">
                    عليه: {formatEgp(c.balancePiasters)}
                  </span>
                ) : (
                  <span className="text-xs text-[#6FBF92]">خالص</span>
                )}
              </div>
              <div className="text-xs text-[#EFE7DA]/60 mt-1">
                {c.phone} · حد ائتماني: {formatEgp(c.creditLimitPiasters)}
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Customer Profile */}
      <div className="lg:col-span-7 leather-card rounded-2xl p-5 flex flex-col gap-4 overflow-y-auto">
        {notice && (
          <div className="px-4 py-2.5 rounded-xl bg-[#6FBF92]/20 text-[#6FBF92] text-sm flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4" />
            <span>{notice}</span>
          </div>
        )}

        {profile ? (
          <>
            <div className="flex flex-wrap justify-between items-start gap-3 pb-3 border-b border-[#C9A66B]/20">
              <div>
                <h2 className="text-xl font-bold text-[#C9A66B]">{profile.party.name}</h2>
                <div className="text-xs text-[#EFE7DA]/70 mt-1">
                  هاتف: {profile.party.phone} · الحد الائتماني: {formatEgp(profile.party.creditLimitPiasters)}
                </div>
              </div>
              <div className="bg-[#141210] border border-[#C9A66B]/30 rounded-xl px-4 py-2.5 text-center">
                <div className="text-[11px] text-[#EFE7DA]/60">الرصيد الآجل المستحق</div>
                <div className="text-2xl font-black text-[#E0A55A]">{formatEgp(profile.party.balancePiasters)}</div>
              </div>
            </div>

            {profile.party.balancePiasters > 0 && (
              <div className="bg-[#141210] rounded-xl p-4 flex flex-wrap items-center gap-3 border border-[#C9A66B]/25">
                <Banknote className="w-5 h-5 text-[#C9A66B]" />
                <input
                  type="number"
                  value={collectEgp}
                  onChange={(e) => setCollectEgp(e.target.value)}
                  placeholder="مبلغ التحصيل (ج.م)"
                  className="flex-1 min-w-[140px] bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2 text-sm"
                />
                <select
                  value={collectMethod}
                  onChange={(e) => setCollectMethod(e.target.value as Exclude<PaymentMethod, 'credit'>)}
                  className="bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2 text-sm"
                >
                  <option value="cash">نقدي (يدخل الدرج)</option>
                  <option value="wallet">محفظة / إنستاباي</option>
                  <option value="card">بطاقة</option>
                </select>
                <button
                  onClick={async () => {
                    const piasters = toPiasters(collectEgp || '0');
                    if (piasters <= 0) return;
                    await window.royalApi.parties.settleBalance({
                      partyId: profile.party.id,
                      amountPiasters: piasters,
                      method: collectMethod,
                      direction: 'collect_from_customer',
                    });
                    setCollectEgp('');
                    setNotice(`تم تحصيل ${formatEgp(piasters)} من حساب ${profile.party.name}`);
                    setTimeout(() => setNotice(''), 4000);
                    await openProfile(profile.party.id);
                    void loadCustomers();
                  }}
                  className="gold-cta px-5 rounded-xl text-xs cursor-pointer"
                >
                  تحصيل دفعة
                </button>
              </div>
            )}

            {/* Warranties */}
            <div>
              <h3 className="font-bold text-sm text-[#C9A66B] mb-2 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                الأجهزة والضمان
              </h3>
              {profile.warranties.length === 0 ? (
                <p className="text-xs text-[#EFE7DA]/50">لا توجد أجهزة مسجلة بضمان لهذا العميل</p>
              ) : (
                <div className="space-y-2">
                  {profile.warranties.map((w) => (
                    <div key={w.saleLineId} className="bg-[#141210] rounded-xl p-3 flex justify-between items-center text-xs">
                      <div>
                        <div className="font-bold">
                          {w.productName} {w.isUsed && <span className="text-[#E0A55A]">[مستعمل]</span>}
                        </div>
                        <div className="text-[#EFE7DA]/60">السيريال: {w.serialNumber || '-'} · تاريخ البيع: {w.soldAt}</div>
                      </div>
                      <span className={`px-2.5 py-1 rounded-full font-bold ${w.active ? 'bg-[#6FBF92]/20 text-[#6FBF92]' : 'bg-[#C8645A]/20 text-[#C8645A]'}`}>
                        {w.active ? `ساري حتى ${w.warrantyEndsAt}` : `منتهي (${w.warrantyEndsAt})`}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Purchases */}
            <div>
              <h3 className="font-bold text-sm text-[#C9A66B] mb-2">سجل المشتريات</h3>
              <div className="space-y-2">
                {profile.purchases.map((p) => (
                  <div key={p.saleId} className="bg-[#141210] rounded-xl p-3 flex justify-between items-center text-xs">
                    <div>
                      <div className="font-bold">{p.invoiceNumber} — {p.createdAt}</div>
                      <div className="text-[#EFE7DA]/60">{p.itemsSummary}</div>
                    </div>
                    <span className="font-bold text-[#C9A66B]">{formatEgp(p.totalPiasters)}</span>
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : (
          <div className="h-full flex flex-col items-center justify-center text-[#EFE7DA]/40">
            <Users className="w-12 h-12 mb-2 opacity-50" />
            <p className="text-sm">اختر عميلاً لعرض مشترياته وضمان أجهزته ورصيده الآجل</p>
          </div>
        )}
      </div>

      {addOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="leather-card rounded-2xl w-full max-w-md p-5 space-y-3">
            <h3 className="text-lg font-bold text-[#C9A66B]">إضافة عميل جديد</h3>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="الاسم *" className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm" />
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="الهاتف *" className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm" />
            <input value={nationalId} onChange={(e) => setNationalId(e.target.value)} placeholder="الرقم القومي (اختياري)" className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm" />
            <input type="number" value={creditLimitEgp} onChange={(e) => setCreditLimitEgp(e.target.value)} placeholder="الحد الائتماني للآجل (ج.م)" className="w-full bg-[#0E0D0C] border border-white/15 rounded-xl px-3 py-2.5 text-sm" />
            <div className="flex gap-2">
              <button
                onClick={async () => {
                  if (!name.trim()) return;
                  await window.royalApi.parties.upsert({
                    type: 'customer',
                    name,
                    phone: phone || '01000000000',
                    nationalId: nationalId || null,
                    creditLimitPiasters: toPiasters(creditLimitEgp || '0'),
                  });
                  setAddOpen(false);
                  setName('');
                  setPhone('');
                  setNationalId('');
                  void loadCustomers();
                }}
                className="gold-cta flex-1 rounded-xl text-sm cursor-pointer"
              >
                حفظ
              </button>
              <button onClick={() => setAddOpen(false)} className="brushed-btn px-4 rounded-xl text-sm">إلغاء</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
