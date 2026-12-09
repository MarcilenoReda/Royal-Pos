import type {
  AppSettings,
  AuditLogEntry,
  Expense,
  Party,
  PartyType,
  PaymentEntry,
  PaymentMethod,
  Product,
  Purchase,
  PurchaseLineInput,
  ReportsOverview,
  ReturnLineInput,
  ReturnRecord,
  Sale,
  SaleLineInput,
  SerialUnit,
  Shift,
  ShiftDrawerSummary,
  StockBatch,
  StocktakeSessionItem,
  UsedConditionRating,
  UsedInspectionChecklist,
  User,
  UserRole,
} from './types';
import type { ScanLookupResult } from '../main/db/repositories/inventoryRepo';
import type { CustomerDisplayPayload } from '../main/services/hardwareService';

export interface RoyalApi {
  auth: {
    listLoginUsers: () => Promise<User[]>;
    loginWithPin: (userId: number, pin: string) => Promise<{ ok: true; user: User } | { ok: false; error: string; lockedSeconds?: number }>;
    logout: () => Promise<void>;
    getCurrentUser: () => Promise<User | null>;
    verifyManagerPin: (pin: string) => Promise<User | null>;
    listAllUsers: () => Promise<User[]>;
    createUser: (input: { name: string; role: UserRole; pin: string; maxDiscountPercent: number }) => Promise<User>;
    updateUser: (userId: number, input: { name?: string; role?: UserRole; pin?: string; maxDiscountPercent?: number; isActive?: boolean }) => Promise<User>;
    listAuditLogs: (limit?: number) => Promise<AuditLogEntry[]>;
  };
  inventory: {
    listProducts: (filters?: { search?: string; category?: string; limit?: number }) => Promise<Product[]>;
    scanCode: (code: string) => Promise<ScanLookupResult>;
    getProductById: (id: number) => Promise<Product | null>;
    upsertProduct: (input: {
      id?: number;
      name: string;
      barcode?: string;
      category: string;
      sellPricePiasters: number;
      costPiasters: number;
      minStock: number;
      isSerialized: boolean;
      trackExpiry: boolean;
      flavor?: string | null;
      nicotine?: string | null;
      volume?: string | null;
      resistance?: string | null;
      color?: string | null;
      etaCode?: string | null;
      initialQty?: number;
      initialExpiryDate?: string | null;
    }) => Promise<Product>;
    getKPIs: () => Promise<{ totalProducts: number; categoryCount: number; totalStockValuePiasters: number; lowStockCount: number; expiringSoonCount: number }>;
    listBatches: (productId: number) => Promise<StockBatch[]>;
    listSerialUnits: (filters?: { productId?: number; onlyInStock?: boolean; onlyUsed?: boolean; status?: string }) => Promise<SerialUnit[]>;
    checkSerialHistory: (serialNumber: string) => Promise<SerialUnit[]>;
    recordDamaged: (input: { productId: number; batchId?: number | null; qty: number; reason: string }) => Promise<void>;
    applyStocktake: (items: StocktakeSessionItem[], managerPin?: string) => Promise<void>;
    importExcelRows: (rows: Array<Record<string, unknown>>) => Promise<{ inserted: number; updated: number }>;
  };
  sales: {
    createOrComplete: (input: {
      partyId?: number | null;
      lines: SaleLineInput[];
      invoiceDiscountPiasters?: number;
      payments: PaymentEntry[];
      ageVerified?: boolean;
      holdOnly?: boolean;
      heldSaleIdToReplace?: number | null;
      managerPin?: string;
      notes?: string | null;
    }) => Promise<Sale>;
    list: (filters?: { status?: string; search?: string; limit?: number }) => Promise<Sale[]>;
    getById: (id: number) => Promise<Sale | null>;
    getByInvoiceNumber: (invoiceNumber: string) => Promise<Sale | null>;
    deleteHeld: (id: number) => Promise<void>;
    reverse: (saleId: number, reason: string) => Promise<Sale>;
  };
  purchases: {
    createSupplierPurchase: (input: {
      partyId: number;
      supplierInvoiceNo: string;
      lines: PurchaseLineInput[];
      shippingCostPiasters?: number;
      paidPiasters: number;
      paymentMethod: PaymentMethod;
      notes?: string | null;
    }) => Promise<Purchase>;
    returnToSupplier: (input: {
      purchaseId: number;
      items: Array<{ productId: number; qty: number }>;
      refundMethod: PaymentMethod;
      reason: string;
    }) => Promise<void>;
    list: (limit?: number) => Promise<Purchase[]>;
    receiveUsedDevice: (input: {
      sellerName: string;
      sellerPhone: string;
      sellerNationalId: string;
      sellerIdPhotoDataUrl?: string | null;
      productId?: number | null;
      productName: string;
      serialNumber: string;
      color?: string | null;
      accessories?: string | null;
      conditionRating: UsedConditionRating;
      inspection: UsedInspectionChecklist;
      devicePhotos: string[];
      costPiasters: number;
      repairCostPiasters?: number;
      sellPricePiasters: number;
      warrantyDays: number;
      paymentMethod: Exclude<PaymentMethod, 'credit'>;
      approveNow: boolean;
      confirmSellBelowCost?: boolean;
    }) => Promise<{ unit: SerialUnit; duplicateHistory: SerialUnit[] }>;
    approvePendingUsedDevice: (input: {
      serialUnitId: number;
      costPiasters: number;
      repairCostPiasters?: number;
      sellPricePiasters: number;
      warrantyDays: number;
      paymentMethod: Exclude<PaymentMethod, 'credit'>;
      confirmSellBelowCost?: boolean;
    }) => Promise<SerialUnit>;
    updateUsedDevicePricing: (serialUnitId: number, input: { sellPricePiasters: number; repairCostPiasters: number }) => Promise<SerialUnit>;
    getUsedDeviceIdPhoto: (serialUnitId: number) => Promise<string | null>;
  };
  returns: {
    create: (input: {
      originalSaleId: number;
      lines: ReturnLineInput[];
      reason: string;
      refundMethod: PaymentMethod;
      isExchange?: boolean;
      exchangeSaleId?: number | null;
      managerPin?: string;
    }) => Promise<ReturnRecord>;
    list: (limit?: number) => Promise<ReturnRecord[]>;
  };
  parties: {
    list: (type?: PartyType | 'all', search?: string) => Promise<Party[]>;
    upsert: (input: {
      id?: number;
      type: PartyType;
      name: string;
      phone: string;
      nationalId?: string | null;
      address?: string | null;
      creditLimitPiasters?: number;
      notes?: string | null;
    }) => Promise<Party>;
    getCustomerProfile: (partyId: number) => Promise<{
      party: Party;
      purchases: Array<{ saleId: number; invoiceNumber: string; createdAt: string; totalPiasters: number; status: string; itemsSummary: string }>;
      warranties: Array<{ saleLineId: number; productName: string; serialNumber: string | null; isUsed: boolean; soldAt: string; warrantyEndsAt: string | null; active: boolean }>;
    }>;
    settleBalance: (input: {
      partyId: number;
      amountPiasters: number;
      method: Exclude<PaymentMethod, 'credit'>;
      direction: 'collect_from_customer' | 'pay_supplier';
      externalRef?: string;
    }) => Promise<Party>;
  };
  shifts: {
    getOpen: () => Promise<Shift | null>;
    listClosed: (limit?: number) => Promise<Shift[]>;
    open: (openingCashPiasters: number) => Promise<Shift>;
    getDrawerSummary: (shiftId: number) => Promise<ShiftDrawerSummary>;
    recordExpense: (input: { shiftId: number; category: string; amountPiasters: number; reason: string }) => Promise<Expense>;
    listExpenses: (shiftId?: number) => Promise<Expense[]>;
    close: (input: {
      shiftId: number;
      denominations: Record<string, number>;
      countedCashPiasters: number;
      varianceReason?: string;
      blindCountUsed: boolean;
    }) => Promise<Shift>;
    openDrawerNoSale: (reason: string) => Promise<{ ok: boolean; message: string }>;
  };
  reports: {
    getOverview: (fromDate: string, toDate: string) => Promise<ReportsOverview>;
    exportExcel: (fileName: string, sheets: Array<{ name: string; rows: Array<Record<string, unknown>> }>) => Promise<{ saved: boolean; filePath?: string }>;
    exportPdf: (title: string, html: string) => Promise<{ saved: boolean; filePath?: string }>;
  };
  settings: {
    get: () => Promise<AppSettings>;
    update: (patch: Partial<AppSettings>) => Promise<AppSettings>;
    chooseFolder: () => Promise<string | null>;
  };
  backup: {
    create: (passphrase?: string) => Promise<{ filePath: string; sizeBytes: number; createdAt: string }>;
    list: () => Promise<Array<{ fileName: string; filePath: string; sizeBytes: number; modifiedAt: string }>>;
    restoreFromDialog: (passphrase?: string) => Promise<{ restored: boolean; restoredAt?: string; idPhotosRestored?: number }>;
  };
  hardware: {
    listPrinters: () => Promise<Array<{ name: string; displayName: string; isDefault: boolean }>>;
    printHtml: (html: string, opts?: { printerName?: string; widthMm?: number; silent?: boolean }) => Promise<{ ok: boolean; error?: string }>;
    kickDrawer: () => Promise<{ ok: boolean; message: string }>;
    updateCustomerDisplay: (payload: CustomerDisplayPayload) => Promise<void>;
    closeCustomerDisplay: () => Promise<void>;
  };
}
