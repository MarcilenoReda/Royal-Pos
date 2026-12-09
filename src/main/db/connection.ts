import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { initializeSchema } from './schema';
import { hashPin } from '../security/crypto';
import { DEFAULT_SETTINGS } from '../../shared/constants';

export interface SeedOptions {
  includeDemoData?: boolean;
}

export function openDatabase(dbPath: string, options?: SeedOptions): Database.Database {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  initializeSchema(db);
  seedInitialData(db, options);
  return db;
}

export function seedInitialData(db: Database.Database, options?: SeedOptions): void {
  const includeDemo = options?.includeDemoData ?? process.env.ROYAL_SEED_DEMO === '1';

  const userCount = (db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number }).cnt;
  if (userCount === 0) {
    const insertUser = db.prepare(`
      INSERT INTO users (name, role, pin_hash, max_discount_percent, is_active)
      VALUES (?, ?, ?, ?, 1)
    `);
    insertUser.run('فادي', 'manager', hashPin('1011'), 100);
    insertUser.run('مارسلينو', 'manager', hashPin('1311'), 100);
    if (includeDemo) {
      insertUser.run('أحمد · كاشير', 'cashier', hashPin('1111'), 10);
      insertUser.run('كريم · أمين المخزن', 'storekeeper', hashPin('2222'), 0);
    }
  }

  const settingsCount = (db.prepare('SELECT COUNT(*) as cnt FROM settings').get() as { cnt: number }).cnt;
  if (settingsCount === 0) {
    const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
      insertSetting.run(k, JSON.stringify(v));
    }
  }

  if (!includeDemo) {
    return;
  }

  const productCount = (db.prepare('SELECT COUNT(*) as cnt FROM products').get() as { cnt: number }).cnt;
  if (productCount === 0) {
    const insertProduct = db.prepare(`
      INSERT INTO products (name, barcode, category, sell_price_piasters, cost_piasters, min_stock, is_serialized, track_expiry, flavor, nicotine, volume, resistance, color, eta_code)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertBatch = db.prepare(`
      INSERT INTO stock_batches (product_id, batch_number, qty, expiry_date, cost_piasters)
      VALUES (?, ?, ?, ?, ?)
    `);
    const insertSerial = db.prepare(`
      INSERT INTO serial_units (product_id, product_name, serial_number, barcode, color, is_used, status, cost_piasters, sell_price_piasters, warranty_days, created_by_user_id)
      VALUES (?, ?, ?, ?, ?, 0, 'in_stock', ?, ?, 90, 1)
    `);

    const items: Array<{
      name: string;
      barcode: string;
      category: string;
      sell: number;
      cost: number;
      min: number;
      serialized: number;
      expiry: number;
      flavor?: string;
      nic?: string;
      vol?: string;
      res?: string;
      color?: string;
      qty: number;
      expDate?: string;
    }> = [
      { name: 'Aura Pod X', barcode: '6220001001', category: 'أجهزة', sell: 95000, cost: 70000, min: 4, serialized: 1, expiry: 0, color: 'أسود برونزي', qty: 12 },
      { name: 'Nova Mini', barcode: '6220001002', category: 'أجهزة', sell: 72000, cost: 52000, min: 4, serialized: 1, expiry: 0, color: 'رمادي', qty: 8 },
      { name: 'Titan 80W', barcode: '6220001003', category: 'أجهزة', sell: 185000, cost: 142000, min: 5, serialized: 1, expiry: 0, color: 'أسود', qty: 3 },
      { name: 'سائل توت مثلج 30ml', barcode: '6220002001', category: 'سوائل', sell: 32000, cost: 21000, min: 6, serialized: 0, expiry: 1, flavor: 'توت مثلج', nic: '35mg', vol: '30ml', qty: 24, expDate: '2028-06-30' },
      { name: 'سائل نعناع 30ml', barcode: '6220002003', category: 'سوائل', sell: 30000, cost: 19500, min: 5, serialized: 0, expiry: 1, flavor: 'نعناع', nic: '20mg', vol: '30ml', qty: 2, expDate: '2027-02-28' },
      { name: 'سائل مانجو 60ml', barcode: '6220002002', category: 'سوائل', sell: 38000, cost: 25000, min: 5, serialized: 0, expiry: 1, flavor: 'مانجو', nic: '3mg', vol: '60ml', qty: 17, expDate: '2028-03-31' },
      { name: 'كويل 0.8Ω (عبوة)', barcode: '6220003001', category: 'كويلات', sell: 26000, cost: 17000, min: 10, serialized: 0, expiry: 0, res: '0.8Ω', qty: 40 },
      { name: 'خرطوشة Aura', barcode: '6220004001', category: 'خراطيش', sell: 21000, cost: 13500, min: 8, serialized: 0, expiry: 0, res: '0.6Ω', qty: 31 },
      { name: 'بطارية 18650', barcode: '6220005001', category: 'بطاريات وشواحن', sell: 29000, cost: 19000, min: 5, serialized: 0, expiry: 0, qty: 0 },
    ];

    db.transaction(() => {
      for (const item of items) {
        const res = insertProduct.run(
          item.name,
          item.barcode,
          item.category,
          item.sell,
          item.cost,
          item.min,
          item.serialized,
          item.expiry,
          item.flavor ?? null,
          item.nic ?? null,
          item.vol ?? null,
          item.res ?? null,
          item.color ?? null,
          `EG-RS-${item.barcode}`
        );
        const productId = Number(res.lastInsertRowid);
        if (item.qty > 0) {
          insertBatch.run(productId, 'BATCH-INIT', item.qty, item.expDate ?? null, item.cost);
        }
        if (item.serialized && item.qty > 0) {
          for (let i = 1; i <= item.qty; i++) {
            const serial = `${item.name.slice(0, 2).toUpperCase()}-${20930 + i}`;
            insertSerial.run(
              productId,
              item.name,
              serial,
              `SU-${productId}-${i}`,
              item.color ?? null,
              item.cost,
              item.sell
            );
          }
        }
      }
    })();
  }

  const partyCount = (db.prepare('SELECT COUNT(*) as cnt FROM parties').get() as { cnt: number }).cnt;
  if (partyCount === 0) {
    const insertParty = db.prepare(`
      INSERT INTO parties (type, name, phone, national_id, address, balance_piasters, credit_limit_piasters)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insertParty.run('supplier', 'مورد تجريبي · القاهرة', '01012345678', null, 'مدينة نصر، القاهرة', 0, 5000000);
    insertParty.run('customer', 'عميل تجريبي · محمود', '01098765432', '29501010123456', 'المعادي، القاهرة', 0, 300000);
  }
}
