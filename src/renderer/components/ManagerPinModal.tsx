import React, { useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';
import type { User } from '../../shared/types';

interface ManagerPinModalProps {
  open: boolean;
  title: string;
  description: string;
  onClose: () => void;
  onApproved: (manager: User, pin: string) => void;
}

export const ManagerPinModal: React.FC<ManagerPinModalProps> = ({
  open,
  title,
  description,
  onClose,
  onApproved,
}) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const mgr = await window.royalApi.auth.verifyManagerPin(pin);
      if (!mgr) {
        setError('رمز المدير غير صحيح');
      } else {
        setPin('');
        onApproved(mgr, pin);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'حدث خطأ');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="leather-card rounded-2xl w-full max-w-md p-6">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2 text-[#C9A66B]">
            <ShieldCheck className="w-6 h-6" />
            <h3 className="text-lg font-bold">{title}</h3>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-white/5 text-[#EFE7DA]/70">
            <X className="w-5 h-5" />
          </button>
        </div>
        <p className="text-sm text-[#EFE7DA]/80 mb-4">{description}</p>
        <form onSubmit={handleSubmit} className="space-y-4">
          <input
            type="password"
            inputMode="numeric"
            autoFocus
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            placeholder="أدخل رمز المدير (PIN)"
            className="w-full bg-[#0E0D0C] border border-[#C9A66B]/30 rounded-xl px-4 py-3 text-center text-xl tracking-[0.5em] text-[#EFE7DA] focus:outline-none focus:border-[#C9A66B]"
          />
          {error && <div className="text-sm text-[#C8645A] bg-[#C8645A]/10 border border-[#C8645A]/30 rounded-lg p-2.5 text-center">{error}</div>}
          <div className="flex gap-3">
            <button type="submit" disabled={loading || pin.length < 4} className="gold-cta flex-1 rounded-xl px-4 py-3">
              {loading ? 'جاري التحقق...' : 'اعتماد المدير'}
            </button>
            <button type="button" onClick={onClose} className="brushed-btn rounded-xl px-5 py-3 text-[#EFE7DA]">
              إلغاء
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
