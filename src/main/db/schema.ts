import type Database from 'better-sqlite3';

export const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('manager', 'cashier', 'storekeeper')),
  pin_hash TEXT NOT NULL,
  max_discount_percent INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  barcode TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL,
  sell_price_piasters INTEGER NOT NULL DEFAULT 0,
  cost_piasters INTEGER NOT NULL DEFAULT 0,
  min_stock INTEGER NOT NULL DEFAULT 5,
  is_serialized INTEGER NOT NULL DEFAULT 0,
  track_expiry INTEGER NOT NULL DEFAULT 0,
  flavor TEXT NULL,
  nicotine TEXT NULL,
  volume TEXT NULL,
  resistance TEXT NULL,
  color TEXT NULL,
  eta_code TEXT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);

CREATE TABLE IF NOT EXISTS stock_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  batch_number TEXT NOT NULL DEFAULT 'DEFAULT',
  qty INTEGER NOT NULL DEFAULT 0,
  expiry_date TEXT NULL,
  cost_piasters INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_batches_product ON stock_batches(product_id);
CREATE INDEX IF NOT EXISTS idx_batches_expiry ON stock_batches(expiry_date);

CREATE TABLE IF NOT EXISTS parties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('customer', 'supplier', 'both')),
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  national_id TEXT NULL,
  address TEXT NULL,
  balance_piasters INTEGER NOT NULL DEFAULT 0,
  credit_limit_piasters INTEGER NOT NULL DEFAULT 0,
  notes TEXT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_parties_phone ON parties(phone);
CREATE INDEX IF NOT EXISTS idx_parties_name ON parties(name);

CREATE TABLE IF NOT EXISTS serial_units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  serial_number TEXT NOT NULL,
  barcode TEXT NOT NULL UNIQUE,
  color TEXT NULL,
  accessories TEXT NULL,
  is_used INTEGER NOT NULL DEFAULT 0,
  condition_rating TEXT NULL CHECK (condition_rating IN ('ممتاز', 'جيد جداً', 'جيد', 'للقطع') OR condition_rating IS NULL),
  inspection_json TEXT NULL,
  repair_cost_piasters INTEGER NOT NULL DEFAULT 0,
  cost_piasters INTEGER NOT NULL DEFAULT 0,
  sell_price_piasters INTEGER NOT NULL DEFAULT 0,
  warranty_days INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('pending_pricing', 'in_stock', 'sold', 'returned', 'damaged')),
  seller_party_id INTEGER NULL REFERENCES parties(id),
  seller_id_photo_enc_path TEXT NULL,
  device_photos_json TEXT NOT NULL DEFAULT '[]',
  approved_by_user_id INTEGER NULL REFERENCES users(id),
  created_by_user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_serials_serial ON serial_units(serial_number);
CREATE INDEX IF NOT EXISTS idx_serials_barcode ON serial_units(barcode);
CREATE INDEX IF NOT EXISTS idx_serials_status ON serial_units(status);

CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  opened_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  closed_at TEXT NULL,
  opening_cash_piasters INTEGER NOT NULL DEFAULT 0,
  expected_cash_piasters INTEGER NULL,
  counted_cash_piasters INTEGER NULL,
  variance_piasters INTEGER NULL,
  variance_reason TEXT NULL,
  denominations_json TEXT NULL,
  blind_count_used INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('open', 'closed')) DEFAULT 'open'
);

CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_number TEXT NOT NULL UNIQUE,
  shift_id INTEGER NULL REFERENCES shifts(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  party_id INTEGER NULL REFERENCES parties(id),
  subtotal_piasters INTEGER NOT NULL DEFAULT 0,
  discount_piasters INTEGER NOT NULL DEFAULT 0,
  tax_piasters INTEGER NOT NULL DEFAULT 0,
  total_piasters INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('completed', 'held', 'reversed', 'partial_return', 'returned')),
  age_verified INTEGER NOT NULL DEFAULT 0,
  eta_status TEXT NOT NULL DEFAULT 'not_submitted',
  eta_uuid TEXT NULL,
  notes TEXT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_sales_invoice ON sales(invoice_number);
CREATE INDEX IF NOT EXISTS idx_sales_created ON sales(created_at);
CREATE INDEX IF NOT EXISTS idx_sales_status ON sales(status);

CREATE TABLE IF NOT EXISTS sale_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  serial_unit_id INTEGER NULL REFERENCES serial_units(id),
  batch_id INTEGER NULL REFERENCES stock_batches(id),
  product_name_snapshot TEXT NOT NULL,
  is_used_snapshot INTEGER NOT NULL DEFAULT 0,
  condition_snapshot TEXT NULL,
  qty INTEGER NOT NULL,
  unit_price_piasters INTEGER NOT NULL,
  unit_cost_piasters INTEGER NOT NULL,
  discount_piasters INTEGER NOT NULL DEFAULT 0,
  line_total_piasters INTEGER NOT NULL,
  warranty_days INTEGER NOT NULL DEFAULT 0,
  warranty_ends_at TEXT NULL,
  returned_qty INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_sale_lines_sale ON sale_lines(sale_id);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference_type TEXT NOT NULL CHECK (reference_type IN ('sale', 'purchase', 'used_purchase', 'return', 'party_settlement', 'purchase_return')),
  reference_id INTEGER NOT NULL,
  shift_id INTEGER NULL REFERENCES shifts(id),
  method TEXT NOT NULL CHECK (method IN ('cash', 'card', 'wallet', 'credit')),
  amount_piasters INTEGER NOT NULL,
  external_ref TEXT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_payments_ref ON payments(reference_type, reference_id);
CREATE INDEX IF NOT EXISTS idx_payments_shift ON payments(shift_id);

CREATE TABLE IF NOT EXISTS returns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  return_number TEXT NOT NULL UNIQUE,
  original_sale_id INTEGER NOT NULL REFERENCES sales(id),
  shift_id INTEGER NULL REFERENCES shifts(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  approved_by_user_id INTEGER NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  total_refund_piasters INTEGER NOT NULL,
  refund_method TEXT NOT NULL CHECK (refund_method IN ('cash', 'card', 'wallet', 'credit')),
  is_exchange INTEGER NOT NULL DEFAULT 0,
  exchange_sale_id INTEGER NULL REFERENCES sales(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS return_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  return_id INTEGER NOT NULL REFERENCES returns(id) ON DELETE CASCADE,
  sale_line_id INTEGER NOT NULL REFERENCES sale_lines(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  serial_unit_id INTEGER NULL REFERENCES serial_units(id),
  qty INTEGER NOT NULL,
  refund_amount_piasters INTEGER NOT NULL,
  disposition TEXT NOT NULL CHECK (disposition IN ('restock', 'damaged'))
);

CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_number TEXT NOT NULL UNIQUE,
  supplier_invoice_no TEXT NOT NULL DEFAULT '',
  party_id INTEGER NOT NULL REFERENCES parties(id),
  shift_id INTEGER NULL REFERENCES shifts(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  shipping_cost_piasters INTEGER NOT NULL DEFAULT 0,
  total_piasters INTEGER NOT NULL DEFAULT 0,
  paid_piasters INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'card', 'wallet', 'credit')),
  status TEXT NOT NULL CHECK (status IN ('completed', 'reversed')) DEFAULT 'completed',
  notes TEXT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS purchase_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL,
  cost_piasters INTEGER NOT NULL,
  sell_price_piasters INTEGER NOT NULL,
  batch_number TEXT NULL,
  expiry_date TEXT NULL
);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shift_id INTEGER NOT NULL REFERENCES shifts(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  category TEXT NOT NULL,
  amount_piasters INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  batch_id INTEGER NULL REFERENCES stock_batches(id),
  serial_unit_id INTEGER NULL REFERENCES serial_units(id),
  type TEXT NOT NULL CHECK (type IN ('sale', 'purchase', 'used_in', 'return_restock', 'return_damaged', 'purchase_return', 'adjustment', 'damaged', 'reversal')),
  qty_delta INTEGER NOT NULL,
  reference_type TEXT NOT NULL,
  reference_id INTEGER NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  notes TEXT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NULL REFERENCES users(id),
  user_name TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TRIGGER IF NOT EXISTS prevent_audit_delete
BEFORE DELETE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'Audit logs are immutable and cannot be deleted');
END;

CREATE TRIGGER IF NOT EXISTS prevent_audit_update
BEFORE UPDATE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'Audit logs are immutable and cannot be modified');
END;

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

export function initializeSchema(db: Database.Database): void {
  db.exec(SCHEMA_SQL);
}
