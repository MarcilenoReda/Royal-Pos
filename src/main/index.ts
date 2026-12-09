import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { hasPermission } from '../shared/permissions';
import { toPiasters } from '../shared/currency';
import type { PermissionAction, User } from '../shared/types';
import { RoyalRepository } from './db/repository';
import { BackupService } from './services/backupService';
import { HardwareService } from './services/hardwareService';

let mainWindow: BrowserWindow | null = null;
let repo: RoyalRepository;
let backupService: BackupService;
const hardwareService = new HardwareService();
let currentUser: User | null = null;

function requireAuth(action?: PermissionAction): User {
  if (!currentUser) {
    throw new Error('يجب تسجيل الدخول أولاً');
  }
  if (action && !hasPermission(currentUser.role, action)) {
    throw new Error('ليس لديك صلاحية لتنفيذ هذا الإجراء');
  }
  return currentUser;
}

function createWindow(): void {
  const iconPath = path.join(__dirname, '../../resources/icon.png');
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1280,
    minHeight: 720,
    title: 'Royal System POS',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    backgroundColor: '#0E0D0C',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
  if (!app.isPackaged) {
    mainWindow.loadURL(devUrl).catch(() => {
      mainWindow?.loadFile(path.join(__dirname, '../../dist/index.html'));
    });
  } else {
    mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  }
}

function registerIpcHandlers(): void {
  // AUTH
  ipcMain.handle('auth:listLoginUsers', () => repo.auth.listUsers(false));
  ipcMain.handle('auth:loginWithPin', (_e, userId: number, pin: string) => {
    const res = repo.auth.authenticateWithPin(userId, pin);
    if (res.ok) currentUser = res.user;
    return res;
  });
  ipcMain.handle('auth:logout', () => {
    if (currentUser) {
      repo.auth.logAudit(currentUser.id, currentUser.name, 'auth.logout', 'user', String(currentUser.id));
    }
    currentUser = null;
  });
  ipcMain.handle('auth:getCurrentUser', () => currentUser);
  ipcMain.handle('auth:verifyManagerPin', (_e, pin: string) => repo.auth.verifyManagerPin(pin));
  ipcMain.handle('auth:listAllUsers', () => {
    requireAuth('admin.users_backup_settings');
    return repo.auth.listUsers(true);
  });
  ipcMain.handle('auth:createUser', (_e, input) => {
    const actor = requireAuth('admin.users_backup_settings');
    return repo.auth.createUser(actor, input);
  });
  ipcMain.handle('auth:updateUser', (_e, userId, input) => {
    const actor = requireAuth('admin.users_backup_settings');
    return repo.auth.updateUser(actor, userId, input);
  });
  ipcMain.handle('auth:listAuditLogs', (_e, limit?: number) => {
    requireAuth('admin.users_backup_settings');
    return repo.auth.listAuditLogs(limit);
  });

  // INVENTORY
  ipcMain.handle('inventory:listProducts', (_e, filters) => {
    const actor = requireAuth();
    const includeCost = hasPermission(actor.role, 'finance.view_cost');
    return repo.inventory.listProducts({ ...filters, includeCost });
  });
  ipcMain.handle('inventory:scanCode', (_e, code: string) => {
    const actor = requireAuth();
    const includeCost = hasPermission(actor.role, 'finance.view_cost');
    return repo.inventory.scanCode(code, includeCost);
  });
  ipcMain.handle('inventory:getProductById', (_e, id: number) => {
    const actor = requireAuth();
    return repo.inventory.getProductById(id, hasPermission(actor.role, 'finance.view_cost'));
  });
  ipcMain.handle('inventory:upsertProduct', (_e, input) => {
    const actor = requireAuth();
    if (actor.role === 'cashier') throw new Error('إدارة الأصناف غير متاحة للكاشير');
    return repo.inventory.upsertProduct(actor, input);
  });
  ipcMain.handle('inventory:getKPIs', () => {
    const actor = requireAuth();
    return repo.inventory.getInventoryKPIs(hasPermission(actor.role, 'finance.view_cost'));
  });
  ipcMain.handle('inventory:listBatches', (_e, productId: number) => {
    requireAuth();
    return repo.inventory.listBatchesForProduct(productId);
  });
  ipcMain.handle('inventory:listSerialUnits', (_e, filters) => {
    const actor = requireAuth();
    return repo.inventory.listSerialUnits({ ...filters, includeCost: hasPermission(actor.role, 'finance.view_cost') });
  });
  ipcMain.handle('inventory:checkSerialHistory', (_e, serial: string) => {
    requireAuth();
    return repo.inventory.checkSerialHistory(serial);
  });
  ipcMain.handle('inventory:recordDamaged', (_e, input) => {
    const actor = requireAuth();
    if (actor.role === 'cashier') throw new Error('تسجيل التالف غير متاح للكاشير');
    repo.inventory.recordDamagedStock(actor, input);
  });
  ipcMain.handle('inventory:applyStocktake', (_e, items, managerPin?: string) => {
    const actor = requireAuth('inventory.stocktake_adjust');
    const approver = actor.role === 'manager' ? actor : managerPin ? repo.auth.verifyManagerPin(managerPin) ?? undefined : undefined;
    repo.inventory.applyStocktake(actor, items, approver);
  });
  ipcMain.handle('inventory:importExcelRows', (_e, rows: Array<Record<string, unknown>>) => {
    const actor = requireAuth();
    if (actor.role === 'cashier') throw new Error('استيراد الأصناف غير متاح للكاشير');
    const parsed = rows.map((r) => ({
      name: String(r.name ?? r['الاسم'] ?? r['الصنف'] ?? ''),
      barcode: String(r.barcode ?? r['الباركود'] ?? ''),
      category: String(r.category ?? r['التصنيف'] ?? 'إكسسوارات'),
      sellPricePiasters: toPiasters(Number(r.sellPrice ?? r['سعر البيع'] ?? r['السعر'] ?? 0)),
      costPiasters: toPiasters(Number(r.costPrice ?? r['التكلفة'] ?? r['سعر الشراء'] ?? 0)),
      qty: Number(r.qty ?? r['الكمية'] ?? 0),
      minStock: Number(r.minStock ?? r['حد التنبيه'] ?? 5),
      flavor: r.flavor ? String(r.flavor) : r['النكهة'] ? String(r['النكهة']) : undefined,
      nicotine: r.nicotine ? String(r.nicotine) : r['النيكوتين'] ? String(r['النيكوتين']) : undefined,
      volume: r.volume ? String(r.volume) : r['الحجم'] ? String(r['الحجم']) : undefined,
      resistance: r.resistance ? String(r.resistance) : r['المقاومة'] ? String(r['المقاومة']) : undefined,
      color: r.color ? String(r.color) : r['اللون'] ? String(r['اللون']) : undefined,
      expiryDate: r.expiryDate ? String(r.expiryDate) : r['الصلاحية'] ? String(r['الصلاحية']) : undefined,
    }));
    return repo.inventory.importProductsBulk(actor, parsed);
  });

  // SALES
  ipcMain.handle('sales:createOrComplete', (_e, input) => {
    const actor = requireAuth('sale.create');
    const settings = repo.shiftsReports.getSettings();
    const openShift = repo.shiftsReports.getOpenShift();
    if (!input.holdOnly && !openShift) {
      throw new Error('يجب فتح وردية أولاً قبل إتمام البيع');
    }
    const managerApprover = input.managerPin ? repo.auth.verifyManagerPin(input.managerPin) ?? undefined : undefined;
    return repo.sales.createOrCompleteSale(actor, {
      ...input,
      shiftId: openShift?.id ?? null,
      taxEnabled: settings.taxEnabled,
      taxRatePercent: settings.taxRatePercent,
      managerApprover,
    });
  });
  ipcMain.handle('sales:list', (_e, filters) => {
    requireAuth();
    return repo.sales.listSales(filters);
  });
  ipcMain.handle('sales:getById', (_e, id: number) => {
    requireAuth();
    return repo.sales.getSaleById(id);
  });
  ipcMain.handle('sales:getByInvoiceNumber', (_e, num: string) => {
    requireAuth();
    return repo.sales.getSaleByInvoiceNumber(num);
  });
  ipcMain.handle('sales:deleteHeld', (_e, id: number) => {
    requireAuth('sale.create');
    repo.sales.deleteHeldSale(id);
  });
  ipcMain.handle('sales:reverse', (_e, saleId: number, reason: string) => {
    const actor = requireAuth('sale.void');
    const openShift = repo.shiftsReports.getOpenShift();
    return repo.sales.reverseSale(actor, saleId, openShift?.id ?? null, reason);
  });

  // PURCHASES & USED DEVICES
  ipcMain.handle('purchases:createSupplierPurchase', (_e, input) => {
    const actor = requireAuth('purchase.create');
    const openShift = repo.shiftsReports.getOpenShift();
    return repo.purchases.createSupplierPurchase(actor, { ...input, shiftId: openShift?.id ?? null });
  });
  ipcMain.handle('purchases:returnToSupplier', (_e, input) => {
    const actor = requireAuth('purchase.create');
    const openShift = repo.shiftsReports.getOpenShift();
    repo.purchases.returnToSupplier(actor, { ...input, shiftId: openShift?.id ?? null });
  });
  ipcMain.handle('purchases:list', (_e, limit?: number) => {
    requireAuth('purchase.create');
    return repo.purchases.listPurchases(limit);
  });
  ipcMain.handle('purchases:receiveUsedDevice', (_e, input) => {
    const actor = requireAuth('used.receive_inspect');
    const openShift = repo.shiftsReports.getOpenShift();
    if (input.approveNow && !openShift) {
      throw new Error('يجب فتح وردية أولاً لخصم قيمة الجهاز من الدرج');
    }
    return repo.purchases.receiveUsedDevice(actor, { ...input, shiftId: openShift?.id ?? null });
  });
  ipcMain.handle('purchases:approvePendingUsedDevice', (_e, input) => {
    const actor = requireAuth('used.price_approve');
    const openShift = repo.shiftsReports.getOpenShift();
    if (!openShift) throw new Error('يجب فتح وردية أولاً لخصم قيمة الجهاز من الدرج');
    return repo.purchases.approvePendingUsedDevice(actor, { ...input, shiftId: openShift.id });
  });
  ipcMain.handle('purchases:updateUsedDevicePricing', (_e, serialUnitId: number, input) => {
    const actor = requireAuth('used.price_approve');
    return repo.purchases.updateUsedDevicePricing(actor, serialUnitId, input);
  });
  ipcMain.handle('purchases:getUsedDeviceIdPhoto', (_e, serialUnitId: number) => {
    const actor = requireAuth('used.price_approve');
    return repo.purchases.getDecryptedSellerIdPhoto(actor, serialUnitId);
  });

  // RETURNS
  ipcMain.handle('returns:create', (_e, input) => {
    const actor = requireAuth('sale.return');
    const openShift = repo.shiftsReports.getOpenShift();
    if (!openShift) throw new Error('يجب فتح وردية أولاً لتسجيل المرتجع');
    const managerApprover = input.managerPin ? repo.auth.verifyManagerPin(input.managerPin) ?? undefined : undefined;
    return repo.returns.createReturn(actor, { ...input, shiftId: openShift.id, managerApprover });
  });
  ipcMain.handle('returns:list', (_e, limit?: number) => {
    requireAuth();
    return repo.returns.listReturns(limit);
  });

  // PARTIES (CUSTOMERS & SUPPLIERS)
  ipcMain.handle('parties:list', (_e, type, search) => {
    requireAuth();
    return repo.parties.listParties(type, search);
  });
  ipcMain.handle('parties:upsert', (_e, input) => {
    requireAuth();
    return repo.parties.upsertParty(input);
  });
  ipcMain.handle('parties:getCustomerProfile', (_e, partyId: number) => {
    requireAuth();
    return repo.parties.getCustomerProfile(partyId);
  });
  ipcMain.handle('parties:settleBalance', (_e, input) => {
    const actor = requireAuth();
    const openShift = repo.shiftsReports.getOpenShift();
    if (input.method === 'cash' && !openShift) {
      throw new Error('يجب فتح وردية أولاً لتحصيل أو سداد نقدي');
    }
    return repo.parties.settleBalance(actor, { ...input, shiftId: openShift?.id ?? null });
  });

  // SHIFTS
  ipcMain.handle('shifts:getOpen', () => {
    requireAuth();
    return repo.shiftsReports.getOpenShift();
  });
  ipcMain.handle('shifts:listClosed', (_e, limit?: number) => {
    requireAuth();
    return repo.shiftsReports.listClosedShifts(limit);
  });
  ipcMain.handle('shifts:open', (_e, openingCashPiasters: number) => {
    const actor = requireAuth();
    return repo.shiftsReports.openShift(actor, openingCashPiasters);
  });
  ipcMain.handle('shifts:getDrawerSummary', (_e, shiftId: number) => {
    requireAuth();
    return repo.shiftsReports.getShiftDrawerSummary(shiftId);
  });
  ipcMain.handle('shifts:recordExpense', (_e, input) => {
    const actor = requireAuth();
    return repo.shiftsReports.recordExpense(actor, input);
  });
  ipcMain.handle('shifts:listExpenses', (_e, shiftId?: number) => {
    requireAuth();
    return repo.shiftsReports.listExpenses(shiftId);
  });
  ipcMain.handle('shifts:close', async (_e, input) => {
    const actor = requireAuth();
    const closed = repo.shiftsReports.closeShift(actor, input);
    const settings = repo.shiftsReports.getSettings();
    if (settings.autoBackupEnabled) {
      try {
        await backupService.createBackup(settings.backupFolderPath || undefined);
      } catch {
        // Backup errors shouldn't block shift closure, logged silently
      }
    }
    return closed;
  });
  ipcMain.handle('shifts:openDrawerNoSale', async (_e, reason: string) => {
    const actor = requireAuth('drawer.open_no_sale');
    const openShift = repo.shiftsReports.getOpenShift();
    repo.shiftsReports.logNoSaleDrawerOpen(actor, openShift?.id ?? null, reason);
    const settings = repo.shiftsReports.getSettings();
    return hardwareService.kickCashDrawer(settings.printerName);
  });

  // REPORTS
  ipcMain.handle('reports:getOverview', (_e, fromDate: string, toDate: string) => {
    requireAuth('finance.view_profit');
    return repo.shiftsReports.getReportsOverview(fromDate, toDate);
  });
  ipcMain.handle('reports:exportExcel', async (_e, fileName: string, sheets: Array<{ name: string; rows: Array<Record<string, unknown>> }>) => {
    requireAuth();
    if (!mainWindow) return { saved: false };
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      defaultPath: `${fileName}.xlsx`,
      filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }],
    });
    if (canceled || !filePath) return { saved: false };
    const wb = XLSX.utils.book_new();
    for (const sh of sheets) {
      const ws = XLSX.utils.json_to_sheet(sh.rows);
      XLSX.utils.book_append_sheet(wb, ws, sh.name.slice(0, 30));
    }
    XLSX.writeFile(wb, filePath);
    return { saved: true, filePath };
  });
  ipcMain.handle('reports:exportPdf', async (_e, title: string, html: string) => {
    requireAuth();
    if (!mainWindow) return { saved: false };
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      defaultPath: `${title}.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return { saved: false };

    const pdfWin = new BrowserWindow({ show: false, width: 900, height: 1100, webPreferences: { sandbox: true } });
    try {
      await pdfWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const pdfBytes = await pdfWin.webContents.printToPDF({ printBackground: true, pageSize: 'A4' });
      fs.writeFileSync(filePath, pdfBytes);
      return { saved: true, filePath };
    } finally {
      pdfWin.close();
    }
  });

  // SETTINGS & BACKUP
  ipcMain.handle('settings:get', () => repo.shiftsReports.getSettings());
  ipcMain.handle('settings:update', (_e, patch) => {
    const actor = requireAuth('admin.users_backup_settings');
    return repo.shiftsReports.updateSettings(actor, patch);
  });
  ipcMain.handle('settings:chooseFolder', async () => {
    requireAuth('admin.users_backup_settings');
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory', 'createDirectory'] });
    return res.canceled ? null : res.filePaths[0] ?? null;
  });
  ipcMain.handle('backup:create', async (_e, passphrase?: string) => {
    const actor = requireAuth('admin.users_backup_settings');
    const settings = repo.shiftsReports.getSettings();
    const res = await backupService.createBackup(settings.backupFolderPath || undefined, passphrase);
    repo.auth.logAudit(actor.id, actor.name, 'backup.create', 'backup', res.filePath, { sizeBytes: res.sizeBytes });
    return res;
  });
  ipcMain.handle('backup:list', () => {
    requireAuth('admin.users_backup_settings');
    const settings = repo.shiftsReports.getSettings();
    return backupService.listBackups(settings.backupFolderPath || undefined);
  });
  ipcMain.handle('backup:restoreFromDialog', async (_e, passphrase?: string) => {
    const actor = requireAuth('admin.users_backup_settings');
    if (!mainWindow) return { restored: false };
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'اختر ملف النسخة الاحتياطية للاستعادة',
      filters: [{ name: 'Royal System Backup', extensions: ['rsbak'] }],
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths[0]) return { restored: false };
    const out = backupService.restoreBackup(res.filePaths[0], passphrase);
    repo.auth.logAudit(actor.id, actor.name, 'backup.restore', 'backup', res.filePaths[0], out);
    return { restored: true, ...out };
  });

  // HARDWARE
  ipcMain.handle('hardware:listPrinters', () => (mainWindow ? hardwareService.listPrinters(mainWindow) : []));
  ipcMain.handle('hardware:printHtml', (_e, html, opts) => hardwareService.printHtmlReceipt(html, opts));
  ipcMain.handle('hardware:kickDrawer', () => {
    requireAuth();
    const settings = repo.shiftsReports.getSettings();
    return hardwareService.kickCashDrawer(settings.printerName);
  });
  ipcMain.handle('hardware:updateCustomerDisplay', (_e, payload) => {
    hardwareService.openOrUpdateCustomerDisplay(payload);
  });
  ipcMain.handle('hardware:closeCustomerDisplay', () => {
    hardwareService.closeCustomerDisplay();
  });
}

if (process.platform === 'win32') {
  app.setAppUserModelId('com.royalsystem.pos');
}

app.whenReady().then(() => {
  const userDataDir = app.getPath('userData');
  const dbPath = path.join(userDataDir, 'data', 'royal_system.db');
  const vaultDir = path.join(userDataDir, 'vault');
  const defaultBackupDir = path.join(userDataDir, 'backups');

  repo = new RoyalRepository(dbPath, vaultDir);
  backupService = new BackupService(repo, defaultBackupDir);

  registerIpcHandlers();
  createWindow();

  // Schedule daily backup check every 6 hours if enabled
  setInterval(() => {
    try {
      const settings = repo.shiftsReports.getSettings();
      if (!settings.autoBackupEnabled) return;
      const existing = backupService.listBackups(settings.backupFolderPath || undefined);
      const today = new Date().toISOString().slice(0, 10);
      const hasToday = existing.some((b) => b.modifiedAt.slice(0, 10) === today);
      if (!hasToday) {
        void backupService.createBackup(settings.backupFolderPath || undefined);
      }
    } catch {
      // silent
    }
  }, 6 * 60 * 60 * 1000);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  hardwareService.closeCustomerDisplay();
  if (repo) repo.close();
  if (process.platform !== 'darwin') app.quit();
});
