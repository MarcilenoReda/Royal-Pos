export type UserRole = 'manager' | 'cashier' | 'storekeeper';

export type PermissionAction =
  | 'sale.create'
  | 'sale.discount'
  | 'sale.return'
  | 'sale.void'
  | 'drawer.open_no_sale'
  | 'product.edit_price'
  | 'purchase.create'
  | 'finance.view_cost'
  | 'finance.view_profit'
  | 'used.receive_inspect'
  | 'used.price_approve'
  | 'inventory.stocktake_adjust'
  | 'admin.users_backup_settings';

export interface User {
  id: number;
  name: string;
  role: UserRole;
  maxDiscountPercent: number;
  isActive: boolean;
  failedAttempts: number;
  lockedUntil: string | null;
  createdAt: string;
}

export interface Product {
  id: number;
  name: string;
  barcode: string;
  category: string;
  sellPricePiasters: number;
  costPiasters: number;
  minStock: number;
  isSerialized: boolean;
  trackExpiry: boolean;
  flavor: string | null;
  nicotine: string | null;
  volume: string | null;
  resistance: string | null;
  color: string | null;
  etaCode: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  // Computed inventory summary
  stockQty?: number;
  nearestExpiry?: string | null;
  usedAvailableCount?: number;
}

export interface StockBatch {
  id: number;
  productId: number;
  batchNumber: string;
  qty: number;
  expiryDate: string | null;
  costPiasters: number;
  createdAt: string;
}

export type UsedConditionRating = 'ممتاز' | 'جيد جداً' | 'جيد' | 'للقطع';
export type SerialUnitStatus = 'pending_pricing' | 'in_stock' | 'sold' | 'returned' | 'damaged';

export interface UsedInspectionChecklist {
  screenAndButtons: 'سليم' | 'عطل جزئي' | 'تالف';
  batteryAndCharging: 'سليم' | 'ضعيف' | 'تالف';
  podOrCoilPort: 'سليم' | 'خدوش' | 'تالف';
  exteriorBody: 'سليم' | 'خدوش خفيفة' | 'خدوش واضحة' | 'كسر';
  boxAndAccessories: 'كاملة' | 'ناقصة' | 'بدون علبة';
  notes: string;
}

export interface SerialUnit {
  id: number;
  productId: number | null;
  productName: string;
  serialNumber: string;
  barcode: string;
  color: string | null;
  accessories: string | null;
  isUsed: boolean;
  conditionRating: UsedConditionRating | null;
  inspection: UsedInspectionChecklist | null;
  repairCostPiasters: number;
  costPiasters: number;
  sellPricePiasters: number;
  warrantyDays: number;
  status: SerialUnitStatus;
  sellerPartyId: number | null;
  sellerName?: string;
  sellerPhone?: string;
  sellerNationalId?: string;
  hasIdPhoto: boolean;
  devicePhotos: string[]; // base64/file refs for device photos
  approvedByUserId: number | null;
  createdByUserId: number;
  createdAt: string;
  updatedAt: string;
}

export type PartyType = 'customer' | 'supplier' | 'both';

export interface Party {
  id: number;
  type: PartyType;
  name: string;
  phone: string;
  nationalId: string | null;
  address: string | null;
  balancePiasters: number; // positive = customer owes shop / or supplier is owed by shop depending on type
  creditLimitPiasters: number;
  notes: string | null;
  createdAt: string;
}

export type PaymentMethod = 'cash' | 'card' | 'wallet' | 'credit';

export interface PaymentEntry {
  method: PaymentMethod;
  amountPiasters: number;
  externalRef?: string;
}

export interface PaymentRecord extends PaymentEntry {
  id: number;
  referenceType: 'sale' | 'purchase' | 'used_purchase' | 'return' | 'party_settlement' | 'purchase_return';
  referenceId: number;
  shiftId: number | null;
  userId: number;
  createdAt: string;
}

export type SaleStatus = 'completed' | 'held' | 'reversed' | 'partial_return' | 'returned';

export interface SaleLineInput {
  productId: number;
  serialUnitId?: number | null;
  batchId?: number | null;
  qty: number;
  unitPricePiasters: number;
  discountPiasters: number;
}

export interface SaleLine {
  id: number;
  saleId: number;
  productId: number;
  serialUnitId: number | null;
  serialNumber?: string | null;
  batchId: number | null;
  productNameSnapshot: string;
  isUsedSnapshot: boolean;
  conditionSnapshot: string | null;
  qty: number;
  unitPricePiasters: number;
  unitCostPiasters: number;
  discountPiasters: number;
  lineTotalPiasters: number;
  warrantyDays: number;
  warrantyEndsAt: string | null;
  returnedQty: number;
}

export interface Sale {
  id: number;
  invoiceNumber: string;
  shiftId: number | null;
  userId: number;
  userName?: string;
  partyId: number | null;
  partyName?: string;
  subtotalPiasters: number;
  discountPiasters: number;
  taxPiasters: number;
  totalPiasters: number;
  status: SaleStatus;
  ageVerified: boolean;
  etaStatus: string;
  etaUuid: string | null;
  notes: string | null;
  createdAt: string;
  lines: SaleLine[];
  payments: PaymentRecord[];
}

export interface ReturnLineInput {
  saleLineId: number;
  qty: number;
  disposition: 'restock' | 'damaged';
}

export interface ReturnRecord {
  id: number;
  returnNumber: string;
  originalSaleId: number;
  originalInvoiceNumber: string;
  shiftId: number | null;
  userId: number;
  userName: string;
  approvedByUserId: number | null;
  reason: string;
  totalRefundPiasters: number;
  refundMethod: PaymentMethod;
  isExchange: boolean;
  exchangeSaleId: number | null;
  createdAt: string;
  lines: Array<{
    id: number;
    saleLineId: number;
    productId: number;
    productName: string;
    serialUnitId: number | null;
    qty: number;
    refundAmountPiasters: number;
    disposition: 'restock' | 'damaged';
  }>;
}

export interface PurchaseLineInput {
  productId: number;
  qty: number;
  costPiasters: number;
  sellPricePiasters: number;
  batchNumber?: string | null;
  expiryDate?: string | null;
}

export interface Purchase {
  id: number;
  invoiceNumber: string;
  supplierInvoiceNo: string;
  partyId: number;
  partyName: string;
  shiftId: number | null;
  userId: number;
  userName: string;
  shippingCostPiasters: number;
  totalPiasters: number;
  paidPiasters: number;
  paymentMethod: PaymentMethod;
  status: 'completed' | 'reversed';
  notes: string | null;
  createdAt: string;
  lines: Array<{
    id: number;
    productId: number;
    productName: string;
    barcode: string;
    qty: number;
    costPiasters: number;
    sellPricePiasters: number;
    batchNumber: string | null;
    expiryDate: string | null;
  }>;
}

export interface Shift {
  id: number;
  userId: number;
  userName: string;
  openedAt: string;
  closedAt: string | null;
  openingCashPiasters: number;
  expectedCashPiasters: number | null;
  countedCashPiasters: number | null;
  variancePiasters: number | null;
  varianceReason: string | null;
  denominationsJson: string | null;
  blindCountUsed: boolean;
  status: 'open' | 'closed';
}

export interface ShiftDrawerSummary {
  shift: Shift;
  openingCashPiasters: number;
  cashSalesPiasters: number;
  customerCashCollectionsPiasters: number;
  cashReturnsPiasters: number;
  expensesPiasters: number;
  supplierCashPaymentsPiasters: number;
  usedDeviceCashPurchasesPiasters: number;
  expectedCashPiasters: number;
}

export interface Expense {
  id: number;
  shiftId: number;
  userId: number;
  userName: string;
  category: string;
  amountPiasters: number;
  reason: string;
  createdAt: string;
}

export interface StocktakeSessionItem {
  productId: number;
  productName: string;
  barcode: string;
  systemQty: number;
  countedQty: number;
  variance: number;
  costPiasters: number;
}

export interface AuditLogEntry {
  id: number;
  userId: number | null;
  userName: string;
  action: string;
  entityType: string;
  entityId: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface AppSettings {
  shopName: string;
  shopAddress: string;
  shopPhone: string;
  shopLogoDataUrl: string;
  receiptPolicy: string;
  receiptWidth: '80mm' | '58mm';
  taxEnabled: boolean;
  taxRatePercent: number;
  requireAge18Confirm: boolean;
  blindShiftCount: boolean;
  autoBackupEnabled: boolean;
  backupFolderPath: string;
  printerName: string;
  labelPrinterName: string;
  customerDisplayEnabled: boolean;
  etaIntegrationReady: boolean;
}

export interface ReportsOverview {
  fromDate: string;
  toDate: string;
  totalSalesPiasters: number;
  previousSalesPiasters: number;
  salesGrowthPercent: number;
  netProfitPiasters: number;
  invoiceCount: number;
  averageInvoicePiasters: number;
  totalReturnsPiasters: number;
  returnCount: number;
  dailySeries: Array<{ date: string; label: string; totalPiasters: number; profitPiasters: number }>;
  topProducts: Array<{ productId: number; name: string; qtySold: number; revenuePiasters: number; profitPiasters: number }>;
  usedVsNew: {
    newRevenuePiasters: number;
    newProfitPiasters: number;
    newUnitsSold: number;
    usedRevenuePiasters: number;
    usedProfitPiasters: number;
    usedUnitsSold: number;
  };
  slowMovingProducts: Array<{ productId: number; name: string; stockQty: number; costValuePiasters: number; daysSinceLastSale: number | null }>;
  cashierPerformance: Array<{ userId: number; userName: string; invoiceCount: number; totalSalesPiasters: number; discountTotalPiasters: number; returnCount: number }>;
}
