import { contextBridge, ipcRenderer } from 'electron';
import type { RoyalApi } from '../shared/ipc';

const api: RoyalApi = {
  auth: {
    listLoginUsers: () => ipcRenderer.invoke('auth:listLoginUsers'),
    loginWithPin: (userId, pin) => ipcRenderer.invoke('auth:loginWithPin', userId, pin),
    logout: () => ipcRenderer.invoke('auth:logout'),
    getCurrentUser: () => ipcRenderer.invoke('auth:getCurrentUser'),
    verifyManagerPin: (pin) => ipcRenderer.invoke('auth:verifyManagerPin', pin),
    listAllUsers: () => ipcRenderer.invoke('auth:listAllUsers'),
    createUser: (input) => ipcRenderer.invoke('auth:createUser', input),
    updateUser: (userId, input) => ipcRenderer.invoke('auth:updateUser', userId, input),
    listAuditLogs: (limit) => ipcRenderer.invoke('auth:listAuditLogs', limit),
  },
  inventory: {
    listProducts: (filters) => ipcRenderer.invoke('inventory:listProducts', filters),
    scanCode: (code) => ipcRenderer.invoke('inventory:scanCode', code),
    getProductById: (id) => ipcRenderer.invoke('inventory:getProductById', id),
    upsertProduct: (input) => ipcRenderer.invoke('inventory:upsertProduct', input),
    getKPIs: () => ipcRenderer.invoke('inventory:getKPIs'),
    listBatches: (productId) => ipcRenderer.invoke('inventory:listBatches', productId),
    listSerialUnits: (filters) => ipcRenderer.invoke('inventory:listSerialUnits', filters),
    checkSerialHistory: (serial) => ipcRenderer.invoke('inventory:checkSerialHistory', serial),
    recordDamaged: (input) => ipcRenderer.invoke('inventory:recordDamaged', input),
    applyStocktake: (items, managerPin) => ipcRenderer.invoke('inventory:applyStocktake', items, managerPin),
    importExcelRows: (rows) => ipcRenderer.invoke('inventory:importExcelRows', rows),
  },
  sales: {
    createOrComplete: (input) => ipcRenderer.invoke('sales:createOrComplete', input),
    list: (filters) => ipcRenderer.invoke('sales:list', filters),
    getById: (id) => ipcRenderer.invoke('sales:getById', id),
    getByInvoiceNumber: (num) => ipcRenderer.invoke('sales:getByInvoiceNumber', num),
    deleteHeld: (id) => ipcRenderer.invoke('sales:deleteHeld', id),
    reverse: (saleId, reason) => ipcRenderer.invoke('sales:reverse', saleId, reason),
  },
  purchases: {
    createSupplierPurchase: (input) => ipcRenderer.invoke('purchases:createSupplierPurchase', input),
    returnToSupplier: (input) => ipcRenderer.invoke('purchases:returnToSupplier', input),
    list: (limit) => ipcRenderer.invoke('purchases:list', limit),
    receiveUsedDevice: (input) => ipcRenderer.invoke('purchases:receiveUsedDevice', input),
    approvePendingUsedDevice: (input) => ipcRenderer.invoke('purchases:approvePendingUsedDevice', input),
    updateUsedDevicePricing: (id, input) => ipcRenderer.invoke('purchases:updateUsedDevicePricing', id, input),
    getUsedDeviceIdPhoto: (id) => ipcRenderer.invoke('purchases:getUsedDeviceIdPhoto', id),
  },
  returns: {
    create: (input) => ipcRenderer.invoke('returns:create', input),
    list: (limit) => ipcRenderer.invoke('returns:list', limit),
  },
  parties: {
    list: (type, search) => ipcRenderer.invoke('parties:list', type, search),
    upsert: (input) => ipcRenderer.invoke('parties:upsert', input),
    getCustomerProfile: (partyId) => ipcRenderer.invoke('parties:getCustomerProfile', partyId),
    settleBalance: (input) => ipcRenderer.invoke('parties:settleBalance', input),
  },
  shifts: {
    getOpen: () => ipcRenderer.invoke('shifts:getOpen'),
    listClosed: (limit) => ipcRenderer.invoke('shifts:listClosed', limit),
    open: (openingCashPiasters) => ipcRenderer.invoke('shifts:open', openingCashPiasters),
    getDrawerSummary: (shiftId) => ipcRenderer.invoke('shifts:getDrawerSummary', shiftId),
    recordExpense: (input) => ipcRenderer.invoke('shifts:recordExpense', input),
    listExpenses: (shiftId) => ipcRenderer.invoke('shifts:listExpenses', shiftId),
    close: (input) => ipcRenderer.invoke('shifts:close', input),
    openDrawerNoSale: (reason) => ipcRenderer.invoke('shifts:openDrawerNoSale', reason),
  },
  reports: {
    getOverview: (fromDate, toDate) => ipcRenderer.invoke('reports:getOverview', fromDate, toDate),
    exportExcel: (fileName, sheets) => ipcRenderer.invoke('reports:exportExcel', fileName, sheets),
    exportPdf: (title, html) => ipcRenderer.invoke('reports:exportPdf', title, html),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (patch) => ipcRenderer.invoke('settings:update', patch),
    chooseFolder: () => ipcRenderer.invoke('settings:chooseFolder'),
  },
  backup: {
    create: (passphrase) => ipcRenderer.invoke('backup:create', passphrase),
    list: () => ipcRenderer.invoke('backup:list'),
    restoreFromDialog: (passphrase) => ipcRenderer.invoke('backup:restoreFromDialog', passphrase),
  },
  hardware: {
    listPrinters: () => ipcRenderer.invoke('hardware:listPrinters'),
    printHtml: (html, opts) => ipcRenderer.invoke('hardware:printHtml', html, opts),
    kickDrawer: () => ipcRenderer.invoke('hardware:kickDrawer'),
    updateCustomerDisplay: (payload) => ipcRenderer.invoke('hardware:updateCustomerDisplay', payload),
    closeCustomerDisplay: () => ipcRenderer.invoke('hardware:closeCustomerDisplay'),
  },
};

contextBridge.exposeInMainWorld('royalApi', api);
