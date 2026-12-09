import React, { useCallback, useEffect, useState } from 'react';
import { DEFAULT_SETTINGS } from '../shared/constants';
import { toPiasters } from '../shared/currency';
import { hasPermission } from '../shared/permissions';
import type { AppSettings, Shift, User } from '../shared/types';
import { AppShell, type NavTab } from './components/AppShell';
import { CustomersScreen } from './screens/CustomersScreen';
import { InventoryScreen } from './screens/InventoryScreen';
import { LoginScreen } from './screens/LoginScreen';
import { PosScreen } from './screens/PosScreen';
import { PurchasesScreen } from './screens/PurchasesScreen';
import { ReportsShiftScreen } from './screens/ReportsShiftScreen';
import { ReturnsScreen } from './screens/ReturnsScreen';
import { SettingsScreen } from './screens/SettingsScreen';

declare global {
  interface Window {
    royalApi: import('../shared/ipc').RoyalApi;
  }
}

export const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [shift, setShift] = useState<Shift | null>(null);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [activeTab, setActiveTab] = useState<NavTab>('pos');
  const [openShiftPrompt, setOpenShiftPrompt] = useState(false);
  const [openingCashEgp, setOpeningCashEgp] = useState('1000');

  const refreshContext = useCallback(async () => {
    const [curUser, curSettings] = await Promise.all([
      window.royalApi.auth.getCurrentUser(),
      window.royalApi.settings.get(),
    ]);
    setSettings(curSettings);
    setUser(curUser);
    if (curUser) {
      const openSh = await window.royalApi.shifts.getOpen();
      setShift(openSh);
      if (!openSh && hasPermission(curUser.role, 'sale.create')) {
        setOpenShiftPrompt(true);
      }
    }
  }, []);

  useEffect(() => {
    void refreshContext();
  }, [refreshContext]);

  const handleLoginSuccess = async (loggedUser: User) => {
    setUser(loggedUser);
    const [openSh, curSettings] = await Promise.all([
      window.royalApi.shifts.getOpen(),
      window.royalApi.settings.get(),
    ]);
    setSettings(curSettings);
    setShift(openSh);
    if (hasPermission(loggedUser.role, 'sale.create')) {
      setActiveTab('pos');
    } else if (hasPermission(loggedUser.role, 'purchase.create')) {
      setActiveTab('purchases');
    } else {
      setActiveTab('inventory');
    }
    if (!openSh) {
      setOpenShiftPrompt(true);
    }
  };

  const handleLock = async () => {
    await window.royalApi.auth.logout();
    setUser(null);
  };

  if (!user) {
    return <LoginScreen settings={settings} onLoginSuccess={(u) => void handleLoginSuccess(u)} />;
  }

  return (
    <>
      <AppShell
        user={user}
        shift={shift}
        settings={settings}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onLockScreen={() => void handleLock()}
      >
        {activeTab === 'pos' && <PosScreen user={user} settings={settings} onGoToReturns={() => setActiveTab('returns')} />}
        {activeTab === 'purchases' && <PurchasesScreen user={user} settings={settings} />}
        {activeTab === 'inventory' && <InventoryScreen user={user} settings={settings} />}
        {activeTab === 'returns' && <ReturnsScreen user={user} settings={settings} />}
        {activeTab === 'customers' && <CustomersScreen />}
        {activeTab === 'reports' && (
          <ReportsShiftScreen
            user={user}
            shift={shift}
            settings={settings}
            onShiftClosed={() => {
              setShift(null);
              setOpenShiftPrompt(true);
            }}
          />
        )}
        {activeTab === 'settings' && (
          <SettingsScreen user={user} settings={settings} onSettingsUpdated={setSettings} />
        )}
      </AppShell>

      {/* Opening Shift Balance Prompt (Page 6 & Page 7) */}
      {openShiftPrompt && !shift && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="leather-card rounded-2xl w-full max-w-md p-6 space-y-4">
            <h2 className="text-xl font-bold text-[#C9A66B]">فتح وردية جديدة</h2>
            <p className="text-xs text-[#EFE7DA]/75">
              أدخل رصيد بداية الدرج النقدي لبدء الوردية وتسجيل كل الحركات النقدية بدقة.
            </p>
            <div>
              <label className="text-xs text-[#EFE7DA]/70 block mb-1">رصيد بداية الدرج (ج.م)</label>
              <input
                type="number"
                autoFocus
                min={0}
                value={openingCashEgp}
                onChange={(e) => setOpeningCashEgp(e.target.value)}
                className="w-full bg-[#0E0D0C] border border-[#C9A66B]/40 rounded-xl px-4 py-3 text-2xl font-black text-center text-[#C9A66B]"
              />
            </div>
            <div className="flex gap-2">
              <button
                onClick={async () => {
                  const opened = await window.royalApi.shifts.open(toPiasters(openingCashEgp || '0'));
                  setShift(opened);
                  setOpenShiftPrompt(false);
                }}
                className="gold-cta flex-1 rounded-xl text-sm cursor-pointer"
              >
                فتح الوردية والبدء
              </button>
              {user.role === 'manager' && (
                <button
                  onClick={() => setOpenShiftPrompt(false)}
                  className="brushed-btn px-4 rounded-xl text-xs cursor-pointer"
                >
                  تصفح بدون وردية
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
