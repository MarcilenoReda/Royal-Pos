import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RoyalRepository } from '../src/main/db/repository';
import { BackupService } from '../src/main/services/backupService';
import { calcWeightedAverageCost, formatEgp, toPiasters } from '../src/shared/currency';
import { DEFAULT_INSPECTION } from '../src/shared/constants';
import { hasPermission } from '../src/shared/permissions';

describe('Royal System POS — Core Integration & Business Rules', () => {
  let tmpDir: string;
  let repo: RoyalRepository;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'royal-pos-test-'));
    repo = new RoyalRepository(path.join(tmpDir, 'data', 'royal.db'), path.join(tmpDir, 'vault'), {
      includeDemoData: true,
    });
  });

  afterEach(() => {
    repo.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('authenticates with hashed PINs, locks out after 5 failed attempts, and enforces RBAC', () => {
    const users = repo.auth.listUsers();
    const manager = users.find((u) => u.role === 'manager')!;
    const cashier = users.find((u) => u.role === 'cashier')!;
    const storekeeper = users.find((u) => u.role === 'storekeeper')!;

    expect(hasPermission(manager.role, 'admin.users_backup_settings')).toBe(true);
    expect(hasPermission(cashier.role, 'sale.void')).toBe(false);
    expect(hasPermission(storekeeper.role, 'sale.create')).toBe(false);
    expect(hasPermission(storekeeper.role, 'purchase.create')).toBe(true);

    // 5 wrong attempts lock cashier account
    for (let i = 0; i < 4; i++) {
      const fail = repo.auth.authenticateWithPin(cashier.id, '9999');
      expect(fail.ok).toBe(false);
    }
    const lockRes = repo.auth.authenticateWithPin(cashier.id, '9999');
    expect(lockRes.ok).toBe(false);
    if (!lockRes.ok) {
      expect(lockRes.lockedSeconds).toBe(60);
    }

    // Even correct PIN is blocked while locked
    const blocked = repo.auth.authenticateWithPin(cashier.id, '1111');
    expect(blocked.ok).toBe(false);

    // Managers log in fine
    const fadiOk = repo.auth.authenticateWithPin(manager.id, '1011');
    expect(fadiOk.ok).toBe(true);
    const marcelino = users.find((u) => u.name === 'مارسلينو')!;
    const marcelinoOk = repo.auth.authenticateWithPin(marcelino.id, '1311');
    expect(marcelinoOk.ok).toBe(true);
  });

  it('prevents deleting or modifying immutable audit logs', () => {
    const manager = repo.auth.listUsers().find((u) => u.role === 'manager')!;
    repo.auth.logAudit(manager.id, manager.name, 'test.event', 'test', '1', { ok: true });
    expect(() => repo.db.prepare('DELETE FROM audit_logs').run()).toThrow(/immutable/i);
    expect(() => repo.db.prepare("UPDATE audit_logs SET action = 'hacked'").run()).toThrow(/immutable/i);
  });

  it('completes sale atomically, blocks expired liquids, respects cashier discount limits, and reverses via movement', () => {
    const users = repo.auth.listUsers();
    const manager = users.find((u) => u.role === 'manager')!;
    const cashier = users.find((u) => u.role === 'cashier')!;
    const shift = repo.shiftsReports.openShift(cashier, toPiasters(1000));

    // Create an expired liquid product
    const expiredProd = repo.inventory.upsertProduct(manager, {
      name: 'سائل منتهي الصلاحية',
      barcode: 'EXP-999',
      category: 'سوائل',
      sellPricePiasters: toPiasters(250),
      costPiasters: toPiasters(150),
      minStock: 2,
      isSerialized: false,
      trackExpiry: true,
      initialQty: 5,
      initialExpiryDate: '2020-01-01',
    });

    expect(() =>
      repo.sales.createOrCompleteSale(cashier, {
        shiftId: shift.id,
        lines: [{ productId: expiredProd.id, qty: 1, unitPricePiasters: expiredProd.sellPricePiasters, discountPiasters: 0 }],
        payments: [{ method: 'cash', amountPiasters: toPiasters(250) }],
      })
    ).toThrow(/منتهي الصلاحية/);

    // Regular sale with discount over cashier 10% limit fails without manager approval
    const pod = repo.inventory.scanCode('6220001001').product!;
    const serials = repo.inventory.listSerialUnits({ productId: pod.id, onlyInStock: true });
    expect(serials.length).toBeGreaterThan(0);

    expect(() =>
      repo.sales.createOrCompleteSale(cashier, {
        shiftId: shift.id,
        lines: [{ productId: pod.id, serialUnitId: serials[0].id, qty: 1, unitPricePiasters: pod.sellPricePiasters, discountPiasters: 0 }],
        invoiceDiscountPiasters: toPiasters(300), // > 10% of 950
        payments: [{ method: 'cash', amountPiasters: toPiasters(650) }],
      })
    ).toThrow(/يتجاوز الحد المسموح/);

    // Complete valid sale
    const sale = repo.sales.createOrCompleteSale(cashier, {
      shiftId: shift.id,
      lines: [{ productId: pod.id, serialUnitId: serials[0].id, qty: 1, unitPricePiasters: pod.sellPricePiasters, discountPiasters: 0 }],
      invoiceDiscountPiasters: toPiasters(50),
      payments: [{ method: 'cash', amountPiasters: toPiasters(1000) }],
      ageVerified: true,
    });
    expect(sale.totalPiasters).toBe(toPiasters(900));
    expect(sale.status).toBe('completed');

    // Serial is now sold
    const updatedSu = repo.inventory.listSerialUnits({ productId: pod.id }).find((s) => s.id === serials[0].id)!;
    expect(updatedSu.status).toBe('sold');

    // Reverse sale by Manager restores serial and offsets drawer
    const reversed = repo.sales.reverseSale(manager, sale.id, shift.id, 'خطأ إدخال');
    expect(reversed.status).toBe('reversed');
    const restoredSu = repo.inventory.listSerialUnits({ productId: pod.id }).find((s) => s.id === serials[0].id)!;
    expect(restoredSu.status).toBe('in_stock');
  });

  it('updates weighted average cost on supplier purchase', () => {
    expect(calcWeightedAverageCost(10, 10000, 10, 20000)).toBe(15000);
    const manager = repo.auth.listUsers().find((u) => u.role === 'manager')!;
    const shift = repo.shiftsReports.openShift(manager, toPiasters(5000));
    const supplier = repo.parties.listParties('supplier')[0];
    const coil = repo.inventory.scanCode('6220003001').product!; // qty 40, cost 170 EGP

    const pur = repo.purchases.createSupplierPurchase(manager, {
      partyId: supplier.id,
      supplierInvoiceNo: 'SUP-777',
      shiftId: shift.id,
      lines: [{ productId: coil.id, qty: 40, costPiasters: toPiasters(210), sellPricePiasters: toPiasters(280) }],
      paidPiasters: toPiasters(5000),
      paymentMethod: 'cash',
    });

    expect(pur.totalPiasters).toBe(toPiasters(8400));
    const updatedCoil = repo.inventory.getProductById(coil.id, true)!;
    expect(updatedCoil.stockQty).toBe(80);
    expect(updatedCoil.costPiasters).toBe(toPiasters(190)); // (40*170 + 40*210) / 80 = 190
    const updatedSupplier = repo.parties.getPartyById(supplier.id)!;
    expect(updatedSupplier.balancePiasters).toBe(toPiasters(3400));
  });

  it('enforces full used device workflow with encrypted ID photo, manager approval, and separate profit report', () => {
    const users = repo.auth.listUsers();
    const manager = users.find((u) => u.role === 'manager')!;
    const cashier = users.find((u) => u.role === 'cashier')!;
    const shift = repo.shiftsReports.openShift(cashier, toPiasters(3000));

    // Cashier cannot immediately approve used device
    expect(() =>
      repo.purchases.receiveUsedDevice(cashier, {
        sellerName: 'خالد علي',
        sellerPhone: '01055555555',
        sellerNationalId: '29901010123456',
        sellerIdPhotoDataUrl: 'data:image/png;base64,SECRET_ID_IMAGE_DATA',
        productName: 'Titan 80W',
        serialNumber: 'USED-SN-100',
        conditionRating: 'جيد جداً',
        inspection: DEFAULT_INSPECTION,
        devicePhotos: [],
        costPiasters: toPiasters(900),
        sellPricePiasters: toPiasters(1300),
        warrantyDays: 14,
        paymentMethod: 'cash',
        shiftId: shift.id,
        approveNow: true,
      })
    ).toThrow(/للمدير فقط/);

    // Cashier saves as pending_pricing
    const intake = repo.purchases.receiveUsedDevice(cashier, {
      sellerName: 'خالد علي',
      sellerPhone: '01055555555',
      sellerNationalId: '29901010123456',
      sellerIdPhotoDataUrl: 'data:image/png;base64,SECRET_ID_IMAGE_DATA',
      productName: 'Titan 80W',
      serialNumber: 'USED-SN-100',
      conditionRating: 'جيد جداً',
      inspection: DEFAULT_INSPECTION,
      devicePhotos: [],
      costPiasters: 0,
      sellPricePiasters: 0,
      warrantyDays: 14,
      paymentMethod: 'cash',
      shiftId: shift.id,
      approveNow: false,
    });
    expect(intake.unit.status).toBe('pending_pricing');
    expect(intake.unit.hasIdPhoto).toBe(true);

    // Cashier cannot decrypt ID photo
    expect(() => repo.purchases.getDecryptedSellerIdPhoto(cashier, intake.unit.id)).toThrow(/المدير فقط/);
    // Manager decrypts ID photo successfully
    expect(repo.purchases.getDecryptedSellerIdPhoto(manager, intake.unit.id)).toBe('data:image/png;base64,SECRET_ID_IMAGE_DATA');

    // Manager approves & pays from drawer
    const approved = repo.purchases.approvePendingUsedDevice(manager, {
      serialUnitId: intake.unit.id,
      costPiasters: toPiasters(900),
      repairCostPiasters: toPiasters(100),
      sellPricePiasters: toPiasters(1400),
      warrantyDays: 14,
      paymentMethod: 'cash',
      shiftId: shift.id,
    });
    expect(approved.status).toBe('in_stock');

    // Sell the used device
    const sale = repo.sales.createOrCompleteSale(cashier, {
      shiftId: shift.id,
      lines: [{ productId: repo.inventory.listProducts()[0].id, serialUnitId: approved.id, qty: 1, unitPricePiasters: approved.sellPricePiasters, discountPiasters: 0 }],
      payments: [{ method: 'cash', amountPiasters: toPiasters(1400) }],
      ageVerified: true,
    });
    expect(sale.lines[0].isUsedSnapshot).toBe(true);

    const today = new Date().toISOString().slice(0, 10);
    const report = repo.shiftsReports.getReportsOverview(today, today);
    expect(report.usedVsNew.usedUnitsSold).toBe(1);
    expect(report.usedVsNew.usedRevenuePiasters).toBe(toPiasters(1400));
    expect(report.usedVsNew.usedProfitPiasters).toBe(toPiasters(400)); // 1400 - (900 + 100)
  });

  it('reconciles shift drawer, handles returns, and restores encrypted backup onto a fresh instance', async () => {
    const manager = repo.auth.listUsers().find((u) => u.role === 'manager')!;
    const shift = repo.shiftsReports.openShift(manager, toPiasters(1000));
    const liquid = repo.inventory.scanCode('6220002001').product!; // 320 EGP

    const sale = repo.sales.createOrCompleteSale(manager, {
      shiftId: shift.id,
      lines: [{ productId: liquid.id, qty: 2, unitPricePiasters: liquid.sellPricePiasters, discountPiasters: 0 }],
      payments: [{ method: 'cash', amountPiasters: toPiasters(700) }], // 640 net cash kept in drawer
    });

    // Return 1 bottle as restock
    repo.returns.createReturn(manager, {
      originalSaleId: sale.id,
      shiftId: shift.id,
      lines: [{ saleLineId: sale.lines[0].id, qty: 1, disposition: 'restock' }],
      reason: 'تبديل',
      refundMethod: 'cash',
    });

    // Expense 100 EGP
    repo.shiftsReports.recordExpense(manager, {
      shiftId: shift.id,
      category: 'ضيافة',
      amountPiasters: toPiasters(100),
      reason: 'شاي وقهوة',
    });

    const summary = repo.shiftsReports.getShiftDrawerSummary(shift.id);
    // 1000 + 640 - 320 - 100 = 1220 EGP
    expect(summary.expectedCashPiasters).toBe(toPiasters(1220));

    // Variance without reason throws
    expect(() =>
      repo.shiftsReports.closeShift(manager, {
        shiftId: shift.id,
        denominations: { '200': 6 },
        countedCashPiasters: toPiasters(1200),
        blindCountUsed: false,
      })
    ).toThrow(/سبب الفرق/);

    const closed = repo.shiftsReports.closeShift(manager, {
      shiftId: shift.id,
      denominations: { '200': 6 },
      countedCashPiasters: toPiasters(1200),
      varianceReason: 'عجز فكة 20 جنيه',
      blindCountUsed: false,
    });
    expect(closed.variancePiasters).toBe(toPiasters(-20));

    // Backup & Restore onto a completely separate machine directory
    const backupSvc = new BackupService(repo, path.join(tmpDir, 'backups'));
    const bak = await backupSvc.createBackup();
    expect(fs.existsSync(bak.filePath)).toBe(true);

    const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'royal-other-pc-'));
    try {
      const otherRepo = new RoyalRepository(path.join(otherDir, 'data', 'royal.db'), path.join(otherDir, 'vault'));
      const otherBackupSvc = new BackupService(otherRepo, path.join(otherDir, 'backups'));
      otherBackupSvc.restoreBackup(bak.filePath);

      const restoredSale = otherRepo.sales.getSaleByInvoiceNumber(sale.invoiceNumber);
      expect(restoredSale).not.toBeNull();
      expect(restoredSale!.totalPiasters).toBe(toPiasters(640));
      otherRepo.close();
    } finally {
      fs.rmSync(otherDir, { recursive: true, force: true });
    }
  });

  it('meets < 0.3s scan & search performance target with 10,000 products', () => {
    const insertProd = repo.db.prepare(
      'INSERT INTO products (name, barcode, category, sell_price_piasters, cost_piasters, min_stock) VALUES (?, ?, ?, ?, ?, ?)'
    );
    repo.db.transaction(() => {
      for (let i = 1; i <= 10000; i++) {
        insertProd.run(`منتج تجريبي رقم ${i}`, `88000${String(i).padStart(6, '0')}`, 'سوائل', 30000, 20000, 5);
      }
    })();

    const t0 = performance.now();
    const scanRes = repo.inventory.scanCode('88000009876');
    const searchRes = repo.inventory.listProducts({ search: '9876', limit: 50 });
    const elapsedMs = performance.now() - t0;

    expect(scanRes.kind).toBe('product');
    expect(scanRes.product?.name).toBe('منتج تجريبي رقم 9876');
    expect(searchRes.length).toBeGreaterThan(0);
    expect(elapsedMs).toBeLessThan(300);
    expect(formatEgp(180000)).toBe('1,800 ج.م');
  });

  it('initializes a clean production database without demo records', () => {
    const prodDir = fs.mkdtempSync(path.join(os.tmpdir(), 'royal-pos-clean-'));
    try {
      const cleanRepo = new RoyalRepository(path.join(prodDir, 'data', 'royal.db'), path.join(prodDir, 'vault'));
      const users = cleanRepo.auth.listUsers(true);
      expect(users).toHaveLength(2);
      expect(users.map((u) => u.name)).toEqual(['فادي', 'مارسلينو']);
      expect(users.every((u) => u.role === 'manager')).toBe(true);

      const tablesToBeEmpty = [
        'products',
        'stock_batches',
        'serial_units',
        'parties',
        'sales',
        'purchases',
        'shifts',
        'returns',
        'expenses',
        'audit_logs',
      ];
      for (const tbl of tablesToBeEmpty) {
        const cnt = (cleanRepo.db.prepare(`SELECT COUNT(*) as cnt FROM ${tbl}`).get() as { cnt: number }).cnt;
        expect(cnt).toBe(0);
      }

      expect(cleanRepo.auth.authenticateWithPin(users[0].id, '1011').ok).toBe(true);
      expect(cleanRepo.auth.authenticateWithPin(users[1].id, '1311').ok).toBe(true);

      const settings = cleanRepo.shiftsReports.getSettings();
      expect(settings.shopName).toBe('ROYAL SYSTEM');
      cleanRepo.close();
    } finally {
      fs.rmSync(prodDir, { recursive: true, force: true });
    }
  });
});
