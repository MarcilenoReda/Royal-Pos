import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Boxes,
  Lock,
  PackagePlus,
  RotateCcw,
  Settings,
  ShoppingCart,
  Users,
} from 'lucide-react';
import { hasPermission } from '../../shared/permissions';
import type { AppSettings, Shift, User } from '../../shared/types';
import { RoyalLogo } from './RoyalLogo';

export type NavTab = 'pos' | 'purchases' | 'inventory' | 'returns' | 'customers' | 'reports' | 'settings';

interface AppShellProps {
  user: User;
  shift: Shift | null;
  settings: AppSettings;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onLockScreen: () => void;
  children: React.ReactNode;
}

const TAB_TITLES: Record<NavTab, string> = {
  pos: 'شاشة البيع',
  purchases: 'المشتريات وشراء المستعمل',
  inventory: 'المخزون والباركود والجرد',
  returns: 'المرتجعات والاستبدال',
  customers: 'العملاء والضمان والآجل',
  reports: 'التقارير وإغلاق الوردية',
  settings: 'الإعدادات والنسخ الاحتياطي',
};

export const AppShell: React.FC<AppShellProps> = ({
  user,
  shift,
  settings,
  activeTab,
  onSelectTab,
  onLockScreen,
  children,
}) => {
  const [clockText, setClockText] = useState('');

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      setClockText(
        now.toLocaleString('ar-EG', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
      );
    };
    updateClock();
    const t = setInterval(updateClock, 15000);
    return () => clearInterval(t);
  }, []);

  const navItems: Array<{ id: NavTab; label: string; icon: React.ReactNode; visible: boolean }> = [
    { id: 'pos', label: 'البيع', icon: <ShoppingCart className="w-5 h-5" />, visible: hasPermission(user.role, 'sale.create') },
    {
      id: 'purchases',
      label: 'المشتريات',
      icon: <PackagePlus className="w-5 h-5" />,
      visible: hasPermission(user.role, 'purchase.create') || hasPermission(user.role, 'used.receive_inspect'),
    },
    { id: 'inventory', label: 'المخزون', icon: <Boxes className="w-5 h-5" />, visible: true },
    { id: 'returns', label: 'المرتجعات', icon: <RotateCcw className="w-5 h-5" />, visible: hasPermission(user.role, 'sale.return') },
    { id: 'customers', label: 'العملاء', icon: <Users className="w-5 h-5" />, visible: user.role !== 'storekeeper' },
    {
      id: 'reports',
      label: 'التقارير والوردية',
      icon: <BarChart3 className="w-5 h-5" />,
      visible: hasPermission(user.role, 'finance.view_profit') || user.role === 'cashier',
    },
    {
      id: 'settings',
      label: 'الإعدادات',
      icon: <Settings className="w-5 h-5" />,
      visible: hasPermission(user.role, 'admin.users_backup_settings'),
    },
  ];

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0E0D0C] text-[#EFE7DA] overflow-hidden select-none">
      {/* Top Status Bar */}
      <header className="h-14 px-4 flex items-center justify-between bg-[#141210] shrink-0">
        <div className="flex items-center gap-3">
          <RoyalLogo size={36} customLogoUrl={settings.shopLogoDataUrl || undefined} />
          <span className="font-bold tracking-widest text-[#C9A66B] text-base">{settings.shopName}</span>
          <span className="text-[#EFE7DA]/30">|</span>
          <h1 className="text-base font-bold text-[#EFE7DA]">{TAB_TITLES[activeTab]}</h1>
        </div>

        <div className="flex items-center gap-2.5 text-xs">
          <span className="px-3 py-1.5 rounded-full bg-[#1F1C18] border border-[#6FBF92]/35 text-[#6FBF92] flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#6FBF92]" />
            {settings.printerName ? 'الطابعة جاهزة' : 'طباعة النظام'}
          </span>
          <span className="px-3 py-1.5 rounded-full bg-[#1F1C18] border border-[#6FBF92]/35 text-[#6FBF92] flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#6FBF92]" />
            قارئ الباركود
          </span>
          <span className="px-3 py-1.5 rounded-full bg-[#1F1C18] border border-[#C9A66B]/30 text-[#EFE7DA]">
            {shift ? `الوردية #${shift.id} · ${user.name}` : `بدون وردية · ${user.name}`}
          </span>
          <span className="px-3 py-1.5 rounded-full bg-[#1F1C18] border border-white/10 text-[#EFE7DA]/80 hidden xl:inline-block">
            {clockText}
          </span>
          <button
            onClick={onLockScreen}
            title="قفل الشاشة وتبديل الموظف"
            className="px-3 py-1.5 rounded-full bg-[#8A5A36]/30 hover:bg-[#8A5A36]/55 border border-[#C9A66B]/40 text-[#EFE7DA] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5 text-[#C9A66B]" />
            <span>قفل سريع</span>
          </button>
        </div>
      </header>

      {/* Ambient Glow Line (Page 4 signature) */}
      <div className="ambient-glow-line shrink-0" />

      {/* Main Content + Right RTL Sidebar */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <aside className="w-24 bg-[#141210] border-l border-[#C9A66B]/15 flex flex-col items-center py-3 gap-2 shrink-0">
          {navItems
            .filter((item) => item.visible)
            .map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => onSelectTab(item.id)}
                  className={`w-20 min-h-[60px] px-1 py-2 rounded-xl flex flex-col items-center justify-center gap-1 text-center transition-all cursor-pointer ${
                    isActive
                      ? 'bg-[#8A5A36] text-[#EFE7DA] border border-[#C9A66B]/70 shadow-lg'
                      : 'text-[#EFE7DA]/65 hover:text-[#EFE7DA] hover:bg-[#1F1C18]'
                  }`}
                >
                  {item.icon}
                  <span className="text-[11px] font-semibold leading-tight">{item.label}</span>
                </button>
              );
            })}
        </aside>

        <main className="flex-1 min-w-0 min-h-0 overflow-auto p-4">{children}</main>
      </div>
    </div>
  );
};
