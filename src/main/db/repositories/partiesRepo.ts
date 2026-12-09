import type Database from 'better-sqlite3';
import type { Party, PartyType, PaymentMethod, User } from '../../../shared/types';
import type { AuthRepository } from './authRepo';

export class PartiesRepository {
  constructor(
    private db: Database.Database,
    private authRepo: AuthRepository
  ) {}

  listParties(type?: PartyType | 'all', search?: string): Party[] {
    const conds: string[] = ['1=1'];
    const params: unknown[] = [];

    if (type === 'customer') {
      conds.push("type IN ('customer', 'both')");
    } else if (type === 'supplier') {
      conds.push("type IN ('supplier', 'both')");
    }
    if (search?.trim()) {
      conds.push('(name LIKE ? OR phone LIKE ? OR national_id LIKE ?)');
      const q = `%${search.trim()}%`;
      params.push(q, q, q);
    }

    const rows = this.db
      .prepare(`SELECT * FROM parties WHERE ${conds.join(' AND ')} ORDER BY id DESC`)
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map(this.mapParty);
  }

  getPartyById(id: number): Party | null {
    const row = this.db.prepare('SELECT * FROM parties WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? this.mapParty(row) : null;
  }

  upsertParty(input: {
    id?: number;
    type: PartyType;
    name: string;
    phone: string;
    nationalId?: string | null;
    address?: string | null;
    creditLimitPiasters?: number;
    notes?: string | null;
  }): Party {
    if (!input.name.trim()) throw new Error('يرجى إدخال الاسم');
    if (input.id) {
      this.db
        .prepare(
          `UPDATE parties SET type = ?, name = ?, phone = ?, national_id = ?, address = ?, credit_limit_piasters = ?, notes = ? WHERE id = ?`
        )
        .run(
          input.type,
          input.name.trim(),
          input.phone.trim(),
          input.nationalId ?? null,
          input.address ?? null,
          input.creditLimitPiasters ?? 0,
          input.notes ?? null,
          input.id
        );
      return this.getPartyById(input.id)!;
    }

    const res = this.db
      .prepare(
        `INSERT INTO parties (type, name, phone, national_id, address, balance_piasters, credit_limit_piasters, notes)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(
        input.type,
        input.name.trim(),
        input.phone.trim(),
        input.nationalId ?? null,
        input.address ?? null,
        input.creditLimitPiasters ?? 0,
        input.notes ?? null
      );
    return this.getPartyById(Number(res.lastInsertRowid))!;
  }

  getCustomerProfile(partyId: number): {
    party: Party;
    purchases: Array<{
      saleId: number;
      invoiceNumber: string;
      createdAt: string;
      totalPiasters: number;
      status: string;
      itemsSummary: string;
    }>;
    warranties: Array<{
      saleLineId: number;
      productName: string;
      serialNumber: string | null;
      isUsed: boolean;
      soldAt: string;
      warrantyEndsAt: string | null;
      active: boolean;
    }>;
  } {
    const party = this.getPartyById(partyId);
    if (!party) throw new Error('العميل غير موجود');

    const salesRows = this.db
      .prepare(
        `SELECT s.id, s.invoice_number, s.created_at, s.total_piasters, s.status,
          GROUP_CONCAT(sl.product_name_snapshot || ' × ' || sl.qty, '، ') as items_summary
         FROM sales s
         LEFT JOIN sale_lines sl ON sl.sale_id = s.id
         WHERE s.party_id = ? AND s.status != 'held'
         GROUP BY s.id
         ORDER BY s.id DESC`
      )
      .all(partyId) as Array<Record<string, unknown>>;

    const warrantyRows = this.db
      .prepare(
        `SELECT sl.id as sale_line_id, sl.product_name_snapshot, su.serial_number, sl.is_used_snapshot,
          s.created_at as sold_at, sl.warranty_ends_at
         FROM sale_lines sl
         JOIN sales s ON s.id = sl.sale_id
         LEFT JOIN serial_units su ON su.id = sl.serial_unit_id
         WHERE s.party_id = ? AND s.status IN ('completed', 'partial_return') AND sl.warranty_days > 0
         ORDER BY s.id DESC`
      )
      .all(partyId) as Array<Record<string, unknown>>;

    const now = Date.now();
    return {
      party,
      purchases: salesRows.map((r) => ({
        saleId: Number(r.id),
        invoiceNumber: String(r.invoice_number),
        createdAt: String(r.created_at),
        totalPiasters: Number(r.total_piasters),
        status: String(r.status),
        itemsSummary: String(r.items_summary || ''),
      })),
      warranties: warrantyRows.map((r) => {
        const endsAt = r.warranty_ends_at ? String(r.warranty_ends_at) : null;
        return {
          saleLineId: Number(r.sale_line_id),
          productName: String(r.product_name_snapshot),
          serialNumber: r.serial_number ? String(r.serial_number) : null,
          isUsed: Boolean(r.is_used_snapshot),
          soldAt: String(r.sold_at),
          warrantyEndsAt: endsAt,
          active: endsAt ? new Date(endsAt).getTime() >= now : false,
        };
      }),
    };
  }

  /**
   * For customer: positive amount reduces customer debt (cash/card/wallet received from customer).
   * For supplier: positive amount reduces shop debt to supplier (paid to supplier).
   */
  settleBalance(
    actor: User,
    input: { partyId: number; shiftId: number | null; amountPiasters: number; method: Exclude<PaymentMethod, 'credit'>; direction: 'collect_from_customer' | 'pay_supplier'; externalRef?: string }
  ): Party {
    if (input.amountPiasters <= 0) throw new Error('المبلغ يجب أن يكون أكبر من صفر');
    return this.db.transaction(() => {
      const party = this.getPartyById(input.partyId);
      if (!party) throw new Error('الطرف غير موجود');

      const signedPayment = input.direction === 'collect_from_customer' ? input.amountPiasters : -input.amountPiasters;
      this.db
        .prepare('UPDATE parties SET balance_piasters = MAX(0, balance_piasters - ?) WHERE id = ?')
        .run(input.amountPiasters, input.partyId);

      this.db
        .prepare(
          `INSERT INTO payments (reference_type, reference_id, shift_id, method, amount_piasters, external_ref, user_id)
           VALUES ('party_settlement', ?, ?, ?, ?, ?, ?)`
        )
        .run(input.partyId, input.shiftId, input.method, signedPayment, input.externalRef ?? null, actor.id);

      this.authRepo.logAudit(actor.id, actor.name, 'party.settlement', 'party', String(input.partyId), {
        direction: input.direction,
        amountPiasters: input.amountPiasters,
        method: input.method,
      });

      return this.getPartyById(input.partyId)!;
    })();
  }

  private mapParty(r: Record<string, unknown>): Party {
    return {
      id: Number(r.id),
      type: r.type as PartyType,
      name: String(r.name),
      phone: String(r.phone),
      nationalId: r.national_id ? String(r.national_id) : null,
      address: r.address ? String(r.address) : null,
      balancePiasters: Number(r.balance_piasters),
      creditLimitPiasters: Number(r.credit_limit_piasters),
      notes: r.notes ? String(r.notes) : null,
      createdAt: String(r.created_at),
    };
  }
}
