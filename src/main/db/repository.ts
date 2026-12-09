import path from 'node:path';
import type Database from 'better-sqlite3';
import { openDatabase, type SeedOptions } from './connection';
import { getOrCreateMasterKey } from '../security/crypto';
import { AuthRepository } from './repositories/authRepo';
import { InventoryRepository } from './repositories/inventoryRepo';
import { PartiesRepository } from './repositories/partiesRepo';
import { SalesRepository } from './repositories/salesRepo';
import { PurchasesRepository } from './repositories/purchasesRepo';
import { ReturnsRepository } from './repositories/returnsRepo';
import { ShiftsReportsRepository } from './repositories/shiftsReportsRepo';

export class RoyalRepository {
  public db: Database.Database;
  public masterKey: Buffer;
  public auth: AuthRepository;
  public inventory: InventoryRepository;
  public parties: PartiesRepository;
  public sales: SalesRepository;
  public purchases: PurchasesRepository;
  public returns: ReturnsRepository;
  public shiftsReports: ShiftsReportsRepository;

  constructor(
    public dbPath: string,
    public vaultDir: string,
    private seedOptions?: SeedOptions
  ) {
    this.masterKey = getOrCreateMasterKey(vaultDir);
    this.db = openDatabase(dbPath, seedOptions);
    this.auth = new AuthRepository(this.db);
    this.inventory = new InventoryRepository(this.db, this.auth);
    this.parties = new PartiesRepository(this.db, this.auth);
    this.sales = new SalesRepository(this.db, this.auth);
    this.purchases = new PurchasesRepository(this.db, this.auth, this.inventory, this.vaultDir, this.masterKey);
    this.returns = new ReturnsRepository(this.db, this.auth, this.sales);
    this.shiftsReports = new ShiftsReportsRepository(this.db, this.auth);
  }

  reopen(): void {
    try {
      this.db.close();
    } catch {
      // ignore if already closed
    }
    this.masterKey = getOrCreateMasterKey(this.vaultDir);
    this.db = openDatabase(this.dbPath, this.seedOptions);
    this.auth = new AuthRepository(this.db);
    this.inventory = new InventoryRepository(this.db, this.auth);
    this.parties = new PartiesRepository(this.db, this.auth);
    this.sales = new SalesRepository(this.db, this.auth);
    this.purchases = new PurchasesRepository(this.db, this.auth, this.inventory, this.vaultDir, this.masterKey);
    this.returns = new ReturnsRepository(this.db, this.auth, this.sales);
    this.shiftsReports = new ShiftsReportsRepository(this.db, this.auth);
  }

  close(): void {
    this.db.close();
  }
}
