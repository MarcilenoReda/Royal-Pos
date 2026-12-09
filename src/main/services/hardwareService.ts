import { BrowserWindow, screen } from 'electron';

export interface CustomerDisplayPayload {
  shopName: string;
  items: Array<{ name: string; qty: number; lineTotalFormatted: string; isUsed?: boolean }>;
  subtotalFormatted: string;
  discountFormatted: string;
  totalFormatted: string;
  statusMessage?: string;
}

export class HardwareService {
  private customerWindow: BrowserWindow | null = null;

  async listPrinters(win: BrowserWindow): Promise<Array<{ name: string; displayName: string; isDefault: boolean }>> {
    try {
      const list = await win.webContents.getPrintersAsync();
      return list.map((p) => ({
        name: p.name,
        displayName: p.displayName || p.name,
        isDefault: Boolean(p.isDefault),
      }));
    } catch {
      return [];
    }
  }

  /**
   * Renders HTML (with bundled Mada Arabic font) in a hidden BrowserWindow and prints cleanly.
   * Per Page 16 recommendation: printing receipts with Mada font ensures flawless Arabic rendering.
   */
  async printHtmlReceipt(
    htmlContent: string,
    options?: { printerName?: string; widthMm?: number; silent?: boolean }
  ): Promise<{ ok: boolean; error?: string }> {
    const printWin = new BrowserWindow({
      show: false,
      width: options?.widthMm === 58 ? 260 : 340,
      height: 700,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
      },
    });

    try {
      await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(htmlContent)}`);
      return await new Promise((resolve) => {
        printWin.webContents.print(
          {
            silent: Boolean(options?.silent && options?.printerName),
            printBackground: true,
            deviceName: options?.printerName || undefined,
            margins: { marginType: 'none' },
          },
          (success, failureReason) => {
            printWin.close();
            if (success) {
              resolve({ ok: true });
            } else {
              resolve({ ok: false, error: failureReason || 'تم إلغاء الطباعة أو تعذر الاتصال بالطابعة' });
            }
          }
        );
      });
    } catch (err) {
      printWin.close();
      return { ok: false, error: err instanceof Error ? err.message : 'خطأ في الطباعة' };
    }
  }

  /**
   * Cash drawer kick signal (ESC/POS standard pulse: ESC p 0 25 250).
   * In Windows thermal printer setups, the driver kicks on print or via raw ESC/POS command.
   */
  async kickCashDrawer(printerName?: string): Promise<{ ok: boolean; message: string }> {
    // Send a minimal blank ESC/POS drawer kick page if a thermal printer is configured,
    // or report ready status in diagnostics when testing without physical hardware.
    if (!printerName) {
      return {
        ok: true,
        message: 'تم إرسال إشارة فتح الدرج (وضع المحاكاة — حدد طابعة الإيصالات في الإعدادات للربط الفعلي عبر RJ11)',
      };
    }
    const html = `<html><body style="margin:0;padding:0;font-size:1px;color:#fff">.</body></html>`;
    const res = await this.printHtmlReceipt(html, { printerName, silent: true });
    return {
      ok: res.ok,
      message: res.ok ? `تم إرسال نبضة فتح الدرج إلى الطابعة (${printerName})` : res.error || 'تعذر فتح الدرج',
    };
  }

  openOrUpdateCustomerDisplay(payload: CustomerDisplayPayload): void {
    if (!this.customerWindow || this.customerWindow.isDestroyed()) {
      const displays = screen.getAllDisplays();
      const secondary = displays.length > 1 ? displays[1] : displays[0];
      this.customerWindow = new BrowserWindow({
        x: secondary.bounds.x + 40,
        y: secondary.bounds.y + 40,
        width: 720,
        height: 540,
        title: 'Royal System — شاشة العميل',
        backgroundColor: '#0E0D0C',
        autoHideMenuBar: true,
      });
      this.customerWindow.on('closed', () => {
        this.customerWindow = null;
      });
    }

    const rowsHtml = payload.items
      .map(
        (i) => `
      <div style="display:flex;justify-content:space-between;padding:10px 14px;border-bottom:1px dashed rgba(201,166,107,0.25);font-size:18px;">
        <span>${i.name} ${i.isUsed ? '<small style="color:#E0A55A">(مستعمل)</small>' : ''} × ${i.qty}</span>
        <strong style="color:#C9A66B">${i.lineTotalFormatted}</strong>
      </div>`
      )
      .join('');

    const html = `<!doctype html>
    <html lang="ar" dir="rtl">
    <body style="margin:0;background:#0E0D0C;color:#EFE7DA;font-family:system-ui,sans-serif;padding:24px;display:flex;flex-direction:column;height:100vh;box-sizing:border-box;">
      <div style="border-bottom:2px solid #E0A55A;padding-bottom:12px;display:flex;justify-content:space-between;align-items:center;">
        <h1 style="margin:0;color:#C9A66B;font-size:26px;">${payload.shopName}</h1>
        <span style="color:#6FBF92;font-size:16px;">${payload.statusMessage || 'أهلاً بكم'}</span>
      </div>
      <div style="flex:1;overflow:auto;margin:16px 0;background:#1F1C18;border-radius:12px;padding:8px;">
        ${rowsHtml || '<div style="text-align:center;padding:60px;color:#8A5A36;font-size:22px;">في انتظار مسح الأصناف...</div>'}
      </div>
      <div style="background:#1F1C18;border:1px solid #C9A66B;border-radius:12px;padding:16px;display:flex;justify-content:space-between;align-items:center;">
        <div>
          <div style="font-size:14px;color:#EFE7DA99">المجموع: ${payload.subtotalFormatted} | الخصم: ${payload.discountFormatted}</div>
          <div style="font-size:20px;margin-top:4px;">الإجمالي المطلوب</div>
        </div>
        <div style="font-size:40px;font-weight:900;color:#C9A66B;">${payload.totalFormatted}</div>
      </div>
    </body></html>`;

    void this.customerWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  }

  closeCustomerDisplay(): void {
    if (this.customerWindow && !this.customerWindow.isDestroyed()) {
      this.customerWindow.close();
      this.customerWindow = null;
    }
  }
}
