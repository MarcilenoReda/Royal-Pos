import type { PermissionAction, UserRole } from './types';

export type PermissionLevel = 'yes' | 'limited' | 'no';

export const ROLE_LABELS: Record<UserRole, string> = {
  manager: 'المدير / المالك',
  cashier: 'الكاشير',
  storekeeper: 'أمين المخزن',
};

export const PERMISSION_MATRIX: Record<PermissionAction, Record<UserRole, PermissionLevel>> = {
  'sale.create': { manager: 'yes', cashier: 'yes', storekeeper: 'no' },
  'sale.discount': { manager: 'yes', cashier: 'limited', storekeeper: 'no' },
  'sale.return': { manager: 'yes', cashier: 'limited', storekeeper: 'no' },
  'sale.void': { manager: 'yes', cashier: 'no', storekeeper: 'no' },
  'drawer.open_no_sale': { manager: 'yes', cashier: 'limited', storekeeper: 'no' },
  'product.edit_price': { manager: 'yes', cashier: 'no', storekeeper: 'no' },
  'purchase.create': { manager: 'yes', cashier: 'no', storekeeper: 'yes' },
  'finance.view_cost': { manager: 'yes', cashier: 'no', storekeeper: 'yes' },
  'finance.view_profit': { manager: 'yes', cashier: 'no', storekeeper: 'no' },
  'used.receive_inspect': { manager: 'yes', cashier: 'yes', storekeeper: 'yes' },
  'used.price_approve': { manager: 'yes', cashier: 'no', storekeeper: 'no' },
  'inventory.stocktake_adjust': { manager: 'yes', cashier: 'no', storekeeper: 'limited' },
  'admin.users_backup_settings': { manager: 'yes', cashier: 'no', storekeeper: 'no' },
};

export function hasPermission(role: UserRole, action: PermissionAction): boolean {
  return PERMISSION_MATRIX[action][role] !== 'no';
}

export function isLimitedPermission(role: UserRole, action: PermissionAction): boolean {
  return PERMISSION_MATRIX[action][role] === 'limited';
}
