import React, { useEffect, useState } from 'react';
import { Delete, ShieldAlert } from 'lucide-react';
import { ROLE_LABELS } from '../../shared/permissions';
import type { AppSettings, User } from '../../shared/types';
import { RoyalLogo } from '../components/RoyalLogo';

interface LoginScreenProps {
  settings: AppSettings;
  onLoginSuccess: (user: User) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ settings, onLoginSuccess }) => {
  const [users, setUsers] = useState<User[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    window.royalApi.auth.listLoginUsers().then((list) => {
      setUsers(list);
      const defaultCashier = list.find((u) => u.role === 'cashier') ?? list[0];
      if (defaultCashier) setSelectedUserId(defaultCashier.id);
    });
  }, []);

  const attemptLogin = async (currentPin: string) => {
    if (!selectedUserId || currentPin.length < 4 || loading) return;
    setLoading(true);
    setError('');
    try {
      const res = await window.royalApi.auth.loginWithPin(selectedUserId, currentPin);
      if (res.ok) {
        setPin('');
        onLoginSuccess(res.user);
      } else {
        setError(res.error);
        setPin('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل الدخول');
      setPin('');
    } finally {
      setLoading(false);
    }
  };

  const appendDigit = (d: string) => {
    if (pin.length >= 6) return;
    const next = pin + d;
    setPin(next);
    setError('');
    if (next.length === 4) {
      void attemptLogin(next);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        appendDigit(e.key);
      } else if (e.key === 'Backspace') {
        setPin((p) => p.slice(0, -1));
      } else if (e.key === 'Enter') {
        void attemptLogin(pin);
      } else if (e.key === 'Escape') {
        setPin('');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="h-screen w-screen carbon-fiber-bg flex items-center justify-center p-6 overflow-auto">
      <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
        {/* Brand Showcase */}
        <div className="flex flex-col items-center justify-center text-center p-8">
          <RoyalLogo size={136} customLogoUrl={settings.shopLogoDataUrl || undefined} />
          <h1 className="mt-6 text-3xl font-light tracking-[0.28em] text-[#C9A66B]">{settings.shopName}</h1>
          <p className="mt-2 text-sm text-[#EFE7DA]/70">نظام إدارة نقطة البيع والمخزون</p>
          <div className="mt-6 w-56 ambient-glow-line" />
          <p className="mt-6 text-xs text-[#EFE7DA]/45">يعمل بالكامل دون إنترنت · الرموز مشفرة</p>
        </div>

        {/* Keypad Card */}
        <div className="leather-card rounded-3xl p-6 w-full max-w-sm mx-auto">
          <h2 className="text-center text-sm font-bold text-[#EFE7DA]/80 mb-3">أدخل رمز المستخدم</h2>

          {/* Quick User Selector Pills */}
          <div className="flex flex-wrap gap-2 justify-center mb-5">
            {users.map((u) => {
              const active = u.id === selectedUserId;
              return (
                <button
                  key={u.id}
                  onClick={() => {
                    setSelectedUserId(u.id);
                    setPin('');
                    setError('');
                  }}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
                    active
                      ? 'bg-[#C9A66B] text-[#0E0D0C]'
                      : 'bg-[#0E0D0C]/70 text-[#EFE7DA]/75 border border-[#C9A66B]/20 hover:border-[#C9A66B]/50'
                  }`}
                >
                  {u.name}
                  <span className="opacity-70 mr-1">({ROLE_LABELS[u.role].split(' ')[0]})</span>
                </button>
              );
            })}
          </div>

          {/* 4-dot PIN Indicator */}
          <div className="flex justify-center gap-3 mb-5" dir="ltr">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className={`w-4 h-4 rounded-full border-2 transition-all ${
                  idx < pin.length
                    ? 'bg-[#C9A66B] border-[#C9A66B] scale-110'
                    : 'border-[#C9A66B]/45 bg-transparent'
                }`}
              />
            ))}
          </div>

          {error && (
            <div className="mb-4 px-3 py-2 rounded-xl bg-[#C8645A]/15 border border-[#C8645A]/40 text-[#C8645A] text-xs flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Numeric Keypad */}
          <div className="grid grid-cols-3 gap-2.5" dir="ltr">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => appendDigit(digit)}
                className="brushed-btn rounded-xl h-14 text-xl font-bold text-[#EFE7DA] cursor-pointer"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setPin('');
                setError('');
              }}
              className="brushed-btn rounded-xl h-14 text-sm font-bold text-[#EFE7DA]/80 flex items-center justify-center gap-1 cursor-pointer"
            >
              <Delete className="w-4 h-4" />
              مسح
            </button>
            <button
              type="button"
              onClick={() => appendDigit('0')}
              className="brushed-btn rounded-xl h-14 text-xl font-bold text-[#EFE7DA] cursor-pointer"
            >
              0
            </button>
            <button
              type="button"
              disabled={pin.length < 4 || loading}
              onClick={() => void attemptLogin(pin)}
              className="gold-cta rounded-xl h-14 text-sm font-black cursor-pointer"
            >
              دخول
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
