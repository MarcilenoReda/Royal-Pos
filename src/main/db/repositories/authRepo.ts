import type Database from 'better-sqlite3';
import { hashPin, verifyPin } from '../../security/crypto';
import type { AuditLogEntry, User, UserRole } from '../../../shared/types';

export class AuthRepository {
  constructor(private db: Database.Database) {}

  listUsers(includeInactive = false): User[] {
    const sql = includeInactive
      ? 'SELECT id, name, role, max_discount_percent, is_active, failed_attempts, locked_until, created_at FROM users ORDER BY id ASC'
      : 'SELECT id, name, role, max_discount_percent, is_active, failed_attempts, locked_until, created_at FROM users WHERE is_active = 1 ORDER BY id ASC';
    const rows = this.db.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map(this.mapUser);
  }

  getUserById(id: number): User | null {
    const row = this.db
      .prepare('SELECT id, name, role, max_discount_percent, is_active, failed_attempts, locked_until, created_at FROM users WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapUser(row) : null;
  }

  authenticateWithPin(userId: number, pin: string): { ok: true; user: User } | { ok: false; error: string; lockedSeconds?: number } {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ? AND is_active = 1').get(userId) as Record<string, unknown> | undefined;
    if (!row) {
      return { ok: false, error: 'المستخدم غير موجود أو غير نشط' };
    }

    const lockedUntil = row.locked_until as string | null;
    if (lockedUntil) {
      const unlockTime = new Date(lockedUntil).getTime();
      const now = Date.now();
      if (unlockTime > now) {
        const remaining = Math.ceil((unlockTime - now) / 1000);
        return {
          ok: false,
          error: `الحساب مقفل مؤقتاً بعد محاولات خاطئة. حاول بعد ${remaining} ثانية`,
          lockedSeconds: remaining,
        };
      }
      this.db.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?').run(userId);
    }

    const valid = verifyPin(pin, String(row.pin_hash));
    if (!valid) {
      const attempts = Number(row.failed_attempts) + 1;
      if (attempts >= 5) {
        const lockUntilIso = new Date(Date.now() + 60 * 1000).toISOString();
        this.db.prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?').run(attempts, lockUntilIso, userId);
        this.logAudit(userId, String(row.name), 'auth.lockout', 'user', String(userId), { attempts });
        return { ok: false, error: 'تم قفل الحساب لمدة 60 ثانية بسبب تكرار الرمز الخاطئ', lockedSeconds: 60 };
      }
      this.db.prepare('UPDATE users SET failed_attempts = ? WHERE id = ?').run(attempts, userId);
      return { ok: false, error: `رمز الدخول غير صحيح (متبقي ${5 - attempts} محاولات)` };
    }

    this.db.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?').run(userId);
    const user = this.mapUser(row);
    this.logAudit(user.id, user.name, 'auth.login', 'user', String(user.id), { role: user.role });
    return { ok: true, user };
  }

  verifyManagerPin(pin: string): User | null {
    const managers = this.db.prepare("SELECT * FROM users WHERE role = 'manager' AND is_active = 1").all() as Array<Record<string, unknown>>;
    for (const m of managers) {
      if (verifyPin(pin, String(m.pin_hash))) {
        return this.mapUser(m);
      }
    }
    return null;
  }

  createUser(actor: User, input: { name: string; role: UserRole; pin: string; maxDiscountPercent: number }): User {
    if (!/^\d{4,6}$/.test(input.pin)) {
      throw new Error('رمز الدخول يجب أن يتكون من 4 إلى 6 أرقام');
    }
    const res = this.db
      .prepare('INSERT INTO users (name, role, pin_hash, max_discount_percent, is_active) VALUES (?, ?, ?, ?, 1)')
      .run(input.name.trim(), input.role, hashPin(input.pin), Math.max(0, Math.min(100, input.maxDiscountPercent)));
    const created = this.getUserById(Number(res.lastInsertRowid))!;
    this.logAudit(actor.id, actor.name, 'user.create', 'user', String(created.id), { name: created.name, role: created.role });
    return created;
  }

  updateUser(
    actor: User,
    userId: number,
    input: { name?: string; role?: UserRole; pin?: string; maxDiscountPercent?: number; isActive?: boolean }
  ): User {
    const existing = this.getUserById(userId);
    if (!existing) throw new Error('المستخدم غير موجود');

    if (input.pin !== undefined && input.pin !== '') {
      if (!/^\d{4,6}$/.test(input.pin)) {
        throw new Error('رمز الدخول يجب أن يتكون من 4 إلى 6 أرقام');
      }
      this.db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(hashPin(input.pin), userId);
    }

    this.db
      .prepare(
        `UPDATE users SET
          name = COALESCE(?, name),
          role = COALESCE(?, role),
          max_discount_percent = COALESCE(?, max_discount_percent),
          is_active = COALESCE(?, is_active)
        WHERE id = ?`
      )
      .run(
        input.name?.trim() ?? null,
        input.role ?? null,
        input.maxDiscountPercent !== undefined ? Math.max(0, Math.min(100, input.maxDiscountPercent)) : null,
        input.isActive !== undefined ? (input.isActive ? 1 : 0) : null,
        userId
      );

    this.logAudit(actor.id, actor.name, 'user.update', 'user', String(userId), {
      role: input.role,
      isActive: input.isActive,
      pinChanged: Boolean(input.pin),
    });
    return this.getUserById(userId)!;
  }

  logAudit(
    userId: number | null,
    userName: string,
    action: string,
    entityType: string,
    entityId: string | null,
    details: Record<string, unknown> = {}
  ): void {
    this.db
      .prepare('INSERT INTO audit_logs (user_id, user_name, action, entity_type, entity_id, details_json) VALUES (?, ?, ?, ?, ?, ?)')
      .run(userId, userName, action, entityType, entityId, JSON.stringify(details));
  }

  listAuditLogs(limit = 200): AuditLogEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      userId: r.user_id !== null ? Number(r.user_id) : null,
      userName: String(r.user_name),
      action: String(r.action),
      entityType: String(r.entity_type),
      entityId: r.entity_id !== null ? String(r.entity_id) : null,
      details: JSON.parse(String(r.details_json || '{}')),
      createdAt: String(r.created_at),
    }));
  }

  private mapUser(r: Record<string, unknown>): User {
    return {
      id: Number(r.id),
      name: String(r.name),
      role: r.role as UserRole,
      maxDiscountPercent: Number(r.max_discount_percent),
      isActive: Boolean(r.is_active),
      failedAttempts: Number(r.failed_attempts),
      lockedUntil: r.locked_until ? String(r.locked_until) : null,
      createdAt: String(r.created_at),
    };
  }
}
