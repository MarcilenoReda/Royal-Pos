import JsBarcode from 'jsbarcode';
import { PAYMENT_METHOD_LABELS } from '../../shared/constants';
import { formatEgp } from '../../shared/currency';
import type { AppSettings, Sale, SerialUnit, ShiftDrawerSummary } from '../../shared/types';

export function generateBarcodeSvgDataUri(value: string, height = 38): string {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  try {
    JsBarcode(svg, value, {
      format: 'CODE128',
      width: 1.5,
      height,
      displayValue: true,
      fontSize: 11,
      margin: 2,
      background: '#ffffff',
      lineColor: '#000000',
    });
    const xml = new XMLSerializer().serializeToString(svg);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  } catch {
    return '';
  }
}

export function buildSaleReceiptHtml(
  sale: Sale,
  settings: AppSettings,
  options?: { isCopy?: boolean; paidAmountPiasters?: number; changePiasters?: number }
): string {
  const widthMm = settings.receiptWidth === '58mm' ? '58mm' : '80mm';
  const barcodeImg = generateBarcodeSvgDataUri(sale.invoiceNumber, 36);
  const totalPaid =
    options?.paidAmountPiasters ??
    sale.payments.reduce((s, p) => s + p.amountPiasters, 0);
  const change = options?.changePiasters ?? Math.max(0, totalPaid - sale.totalPiasters);

  const linesHtml = sale.lines
    .map(
      (l) => `
      <tr>
        <td style="padding:3px 0;text-align:right;">
          <div style="font-weight:700;">${l.productNameSnapshot} × ${l.qty}</div>
          ${l.isUsedSnapshot ? `<div style="font-size:10px;">[مستعمل${l.conditionSnapshot ? ` - ${l.conditionSnapshot}` : ''}]</div>` : ''}
          ${l.serialNumber ? `<div style="font-size:10px;">سيريال: ${l.serialNumber}</div>` : ''}
          ${l.warrantyEndsAt ? `<div style="font-size:10px;">ضمان حتى: ${l.warrantyEndsAt}</div>` : ''}
        </td>
        <td style="padding:3px 0;text-align:left;vertical-align:top;font-weight:700;white-space:nowrap;">
          ${formatEgp(l.lineTotalPiasters, false)}
        </td>
      </tr>`
    )
    .join('');

  const paymentsHtml = sale.payments
    .map(
      (p) =>
        `<div style="display:flex;justify-content:space-between;font-size:11px;">
          <span>مدفوع (${PAYMENT_METHOD_LABELS[p.method]})${p.externalRef ? ` [${p.externalRef}]` : ''}</span>
          <span>${formatEgp(p.amountPiasters, false)}</span>
        </div>`
    )
    .join('');

  return `<!doctype html>
  <html lang="ar" dir="rtl">
  <head>
    <meta charset="utf-8" />
    <style>
      @page { margin: 0; size: ${widthMm} auto; }
      body {
        width: ${widthMm};
        margin: 0 auto;
        padding: 8px;
        font-family: "Mada", system-ui, sans-serif;
        color: #000;
        background: #fff;
        font-size: 12px;
        box-sizing: border-box;
      }
    </style>
  </head>
  <body>
    ${options?.isCopy ? '<div style="text-align:center;border:1px solid #000;padding:2px 6px;font-weight:900;font-size:13px;margin-bottom:6px;">«نسخة مطبوعة»</div>' : ''}
    <div style="text-align:center;border-bottom:1px dashed #000;padding-bottom:6px;margin-bottom:6px;">
      ${settings.shopLogoDataUrl ? `<img src="${settings.shopLogoDataUrl}" style="max-height:42px;margin-bottom:4px;" />` : ''}
      <div style="font-size:16px;font-weight:900;letter-spacing:1px;">${settings.shopName}</div>
      <div style="font-size:11px;">${settings.shopAddress} · ${settings.shopPhone}</div>
    </div>
    <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:4px;">
      <span>فاتورة: <strong>${sale.invoiceNumber}</strong></span>
      <span>${sale.createdAt}</span>
    </div>
    <div style="display:flex;justify-content:space-between;font-size:11px;border-bottom:1px dashed #000;padding-bottom:6px;margin-bottom:6px;">
      <span>الكاشير: ${sale.userName || '-'}</span>
      <span>العميل: ${sale.partyName || 'عميل نقدي'}</span>
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:12px;">
      <tbody>${linesHtml}</tbody>
    </table>
    <div style="border-top:1px dashed #000;margin-top:6px;padding-top:6px;">
      <div style="display:flex;justify-content:space-between;font-size:11px;">
        <span>المجموع الفرعي</span>
        <span>${formatEgp(sale.subtotalPiasters, false)}</span>
      </div>
      ${
        sale.discountPiasters > 0
          ? `<div style="display:flex;justify-content:space-between;font-size:11px;">
              <span>الخصم</span>
              <span>-${formatEgp(sale.discountPiasters, false)}</span>
            </div>`
          : ''
      }
      ${
        sale.taxPiasters > 0
          ? `<div style="display:flex;justify-content:space-between;font-size:11px;">
              <span>الضريبة (${settings.taxRatePercent}%)</span>
              <span>${formatEgp(sale.taxPiasters, false)}</span>
            </div>`
          : ''
      }
      <div style="display:flex;justify-content:space-between;font-size:16px;font-weight:900;margin:4px 0;">
        <span>الإجمالي</span>
        <span>${formatEgp(sale.totalPiasters)}</span>
      </div>
      ${paymentsHtml}
      ${
        change > 0
          ? `<div style="display:flex;justify-content:space-between;font-size:12px;font-weight:700;margin-top:2px;">
              <span>الباقي للعميل</span>
              <span>${formatEgp(change)}</span>
            </div>`
          : ''
      }
    </div>
    ${
      barcodeImg
        ? `<div style="text-align:center;margin-top:8px;">
            <img src="${barcodeImg}" style="max-width:95%;height:auto;" />
          </div>`
        : ''
    }
    <div style="text-align:center;font-size:10px;border-top:1px dashed #000;margin-top:6px;padding-top:6px;line-height:1.4;">
      <div>${settings.receiptPolicy}</div>
      <div style="font-weight:700;margin-top:4px;">شكراً لزيارتكم</div>
    </div>
  </body>
  </html>`;
}

export function buildUsedPurchaseReceiptHtml(unit: SerialUnit, settings: AppSettings): string {
  const widthMm = settings.receiptWidth === '58mm' ? '58mm' : '80mm';
  const barcodeImg = generateBarcodeSvgDataUri(unit.barcode, 34);
  return `<!doctype html>
  <html lang="ar" dir="rtl">
  <head><meta charset="utf-8" /><style>@page{margin:0;size:${widthMm} auto;}body{width:${widthMm};margin:0 auto;padding:10px;font-family:"Mada",sans-serif;color:#000;background:#fff;font-size:12px;}</style></head>
  <body>
    <div style="text-align:center;border-bottom:1px dashed #000;padding-bottom:6px;">
      <div style="font-size:15px;font-weight:900;">${settings.shopName}</div>
      <div style="font-weight:700;">إيصال شراء جهاز مستعمل وإقرار ملكية</div>
      <div style="font-size:11px;">${unit.createdAt}</div>
    </div>
    <div style="margin:8px 0;line-height:1.6;">
      <div><strong>البائع:</strong> ${unit.sellerName || '-'}</div>
      <div><strong>الهاتف:</strong> ${unit.sellerPhone || '-'}</div>
      <div><strong>الرقم القومي:</strong> ${unit.sellerNationalId || '-'}</div>
      <div style="border-top:1px dashed #000;margin:6px 0;"></div>
      <div><strong>الجهاز:</strong> ${unit.productName}</div>
      <div><strong>السيريال:</strong> ${unit.serialNumber}</div>
      <div><strong>التقييم:</strong> ${unit.conditionRating || '-'}</div>
      <div><strong>الملحقات:</strong> ${unit.accessories || 'بدون'}</div>
      <div style="font-size:15px;font-weight:900;margin-top:4px;">مبلغ الشراء المدفوع: ${formatEgp(unit.costPiasters)}</div>
    </div>
    <div style="border:1px solid #000;padding:6px;font-size:11px;line-height:1.5;margin:8px 0;">
      <strong>إقرار ملكية:</strong> أقر أنا البائع المذكور أعلاه بأن الجهاز الموصوف عاليه مملوك لي ملكية كاملة وخالٍ من أي حقوق للغير ولم يتم الحصول عليه بطريقة غير مشروعة، وقد استلمت المبلغ الموضح بالكامل.
    </div>
    <div style="display:flex;justify-content:space-between;margin-top:18px;font-size:11px;">
      <span>توقيع البائع: ................</span>
      <span>الموظف: ................</span>
    </div>
    ${barcodeImg ? `<div style="text-align:center;margin-top:10px;"><img src="${barcodeImg}" style="max-width:90%;" /></div>` : ''}
  </body></html>`;
}

export function buildShiftClosingReceiptHtml(summary: ShiftDrawerSummary, settings: AppSettings): string {
  const widthMm = settings.receiptWidth === '58mm' ? '58mm' : '80mm';
  const s = summary.shift;
  return `<!doctype html>
  <html lang="ar" dir="rtl">
  <head><meta charset="utf-8" /><style>@page{margin:0;size:${widthMm} auto;}body{width:${widthMm};margin:0 auto;padding:10px;font-family:"Mada",sans-serif;color:#000;background:#fff;font-size:12px;}</style></head>
  <body>
    <div style="text-align:center;border-bottom:1px dashed #000;padding-bottom:6px;">
      <div style="font-size:15px;font-weight:900;">${settings.shopName}</div>
      <div style="font-weight:700;">تقرير إغلاق الوردية #${s.id}</div>
      <div style="font-size:11px;">الكاشير: ${s.userName}</div>
      <div style="font-size:10px;">فتح: ${s.openedAt}</div>
      <div style="font-size:10px;">إغلاق: ${s.closedAt || '-'}</div>
    </div>
    <div style="margin:8px 0;line-height:1.7;">
      <div style="display:flex;justify-content:space-between;"><span>رصيد البداية:</span><span>${formatEgp(summary.openingCashPiasters)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>مبيعات نقدية:</span><span>+${formatEgp(summary.cashSalesPiasters)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>تحصيل عملاء:</span><span>+${formatEgp(summary.customerCashCollectionsPiasters)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>مرتجعات نقدية:</span><span>-${formatEgp(summary.cashReturnsPiasters)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>مصروفات:</span><span>-${formatEgp(summary.expensesPiasters)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>مدفوعات موردين:</span><span>-${formatEgp(summary.supplierCashPaymentsPiasters)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>شراء مستعمل:</span><span>-${formatEgp(summary.usedDeviceCashPurchasesPiasters)}</span></div>
      <div style="border-top:1px dashed #000;margin:6px 0;"></div>
      <div style="display:flex;justify-content:space-between;font-weight:700;"><span>الرصيد المتوقع:</span><span>${formatEgp(summary.expectedCashPiasters)}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:900;font-size:14px;"><span>العد الفعلي:</span><span>${formatEgp(s.countedCashPiasters ?? 0)}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:700;"><span>الفرق:</span><span>${formatEgp(s.variancePiasters ?? 0)}</span></div>
      ${s.varianceReason ? `<div style="font-size:11px;margin-top:4px;"><strong>سبب الفرق:</strong> ${s.varianceReason}</div>` : ''}
    </div>
  </body></html>`;
}

export function buildBarcodeLabelsHtml(
  items: Array<{ name: string; barcode: string; pricePiasters: number; tag?: string; qty: number }>,
  shopName: string
): string {
  const labels: string[] = [];
  for (const item of items) {
    const img = generateBarcodeSvgDataUri(item.barcode, 32);
    const count = Math.max(1, Math.min(100, item.qty));
    for (let i = 0; i < count; i++) {
      labels.push(`
        <div style="width:48mm;height:28mm;border:1px dotted #ccc;padding:3px 5px;display:inline-flex;flex-direction:column;justify-content:space-between;align-items:center;box-sizing:border-box;margin:2px;page-break-inside:avoid;">
          <div style="font-size:9px;font-weight:700;width:100%;display:flex;justify-content:space-between;">
            <span>${shopName}</span>
            ${item.tag ? `<span style="border:1px solid #000;padding:0 2px;">${item.tag}</span>` : ''}
          </div>
          <div style="font-size:10px;font-weight:700;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:44mm;">${item.name}</div>
          ${img ? `<img src="${img}" style="max-width:42mm;max-height:14mm;" />` : `<span>${item.barcode}</span>`}
          <div style="font-size:12px;font-weight:900;">${formatEgp(item.pricePiasters)}</div>
        </div>`);
    }
  }
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8" /><style>body{font-family:"Mada",sans-serif;margin:4px;background:#fff;color:#000;}</style></head><body>${labels.join('')}</body></html>`;
}
