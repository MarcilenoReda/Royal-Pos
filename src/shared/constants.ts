import type { AppSettings, PaymentMethod, UsedConditionRating, UsedInspectionChecklist } from './types';

export const PRODUCT_CATEGORIES = [
  'أجهزة',
  'سوائل',
  'كويلات',
  'خراطيش',
  'بطاريات وشواحن',
  'إكسسوارات',
] as const;

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'نقدي',
  card: 'بطاقة',
  wallet: 'محفظة / إنستاباي',
  credit: 'آجل',
};

export const USED_RATINGS: UsedConditionRating[] = ['ممتاز', 'جيد جداً', 'جيد', 'للقطع'];

export const DEFAULT_INSPECTION: UsedInspectionChecklist = {
  screenAndButtons: 'سليم',
  batteryAndCharging: 'سليم',
  podOrCoilPort: 'سليم',
  exteriorBody: 'سليم',
  boxAndAccessories: 'كاملة',
  notes: '',
};

export const EGP_DENOMINATIONS = [200, 100, 50, 20, 10, 5, 1] as const;

export const EXPENSE_CATEGORIES = [
  'ضيافة ومشروبات',
  'مستلزمات نظافة وتغليف',
  'نقل وشحن',
  'صيانة محل',
  'فواتير ومرافق',
  'نثريات أخرى',
] as const;

export const RETURN_REASONS = [
  'عيب صناعة',
  'غير مطابق للمواصفات',
  'تبديل نكهة أو مقاومة (غير مفتوح)',
  'ضمان جهاز مستعمل',
  'تلف أثناء النقل',
  'أخرى',
] as const;

export const DEFAULT_SETTINGS: AppSettings = {
  shopName: 'ROYAL SYSTEM',
  shopAddress: 'القاهرة — مصر',
  shopPhone: '01000000000',
  shopLogoDataUrl: '',
  receiptPolicy: 'الاستبدال والاسترجاع خلال 14 يوماً بحالته الأصلية وبأصل الإيصال. السوائل المفتوحة لا ترد.',
  receiptWidth: '80mm',
  taxEnabled: false,
  taxRatePercent: 14,
  requireAge18Confirm: true,
  blindShiftCount: false,
  autoBackupEnabled: true,
  backupFolderPath: '',
  printerName: '',
  labelPrinterName: '',
  customerDisplayEnabled: false,
  etaIntegrationReady: true,
};

export const SHORTCUT_LABELS = [
  { key: 'F2', label: 'البحث' },
  { key: 'F4', label: 'تعليق الفاتورة' },
  { key: 'F5', label: 'استرجاع معلقة' },
  { key: 'F6', label: 'مرتجع' },
  { key: 'F8', label: 'فتح الدرج' },
  { key: 'F9', label: 'الدفع' },
  { key: 'Esc', label: 'إلغاء ورجوع' },
  { key: 'Enter', label: 'تأكيد' },
] as const;
