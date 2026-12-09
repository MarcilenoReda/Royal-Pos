# Royal System POS (الإصدار 1.1)

تطبيق سطح مكتب (Electron + React + TypeScript + SQLite) لإدارة نقطة البيع والمشتريات والمخزون لمحلات أجهزة التدخين الإلكتروني (الفيب) بواجهة عربية كاملة (`RTL`) ويعمل **100% دون إنترنت**.

## البنية التقنية
- **الواجهة (`Renderer`)**: React 18 + TypeScript + Tailwind CSS v4 + خط **Mada** مدمج محلياً (`@fontsource/mada`).
- **العملية الرئيسية (`Main` + `Preload + IPC`)**: Node/Electron مع عزل السياق (`contextIsolation: true`, `nodeIntegration: false`).
- **قاعدة البيانات**: SQLite (`better-sqlite3` بوضع WAL و `synchronous = FULL`) خلف طبقة **Repository Pattern** مستقلة (`src/main/db/repositories/`)، مع تخزين جميع المبالغ المالية **بالقرش (أعداد صحيحة)** وتنفيذ الفواتير في معاملات ذرية (`Transactions`).
- **الأمان والتشفير**:
  - تشفير رموز الدخول (`PIN`) بخوارزمية `scrypt` مع Salt عشوائي وقفل مؤقت بعد 5 محاولات خاطئة.
  - تشفير صور بطاقات عملاء المستعمل والنسخ الاحتياطية (`.rsbak`) بـ `AES-256-GCM`.
  - سجل مراجعة (`audit_logs`) محمي بـ SQLite Triggers تمنع الحذف أو التعديل.

## الأوامر الأساسية
```bash
npm install          # تثبيت الحزم
npm run dev          # تشغيل بيئة التطوير (Vite + Electron)
npm run typecheck    # فحص أنواع TypeScript
npm test             # تشغيل الاختبارات (Vitest)
npm run build        # بناء الواجهة وكود Electron
npm run pack:win     # إنشاء ملف التثبيت لنظام Windows (.exe)
```

راجع دليل المستخدم المختصر بالعربية في [docs/دليل_الاستخدام.md](docs/دليل_الاستخدام.md).
