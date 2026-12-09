import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { decryptBuffer, encryptBuffer } from '../security/crypto';
import type { RoyalRepository } from '../db/repository';

const PORTABLE_BACKUP_SALT = 'RoyalSystemPOS-v1.1-PortableBackupKey-2026';

function derivePortableBackupKey(passphrase?: string): Buffer {
  return crypto.scryptSync(passphrase?.trim() || 'ROYAL_SYSTEM_DEFAULT_KEY', PORTABLE_BACKUP_SALT, 32);
}

interface BackupPayload {
  format: 'royal-backup-v1';
  createdAt: string;
  dbSha256: string;
  dbBase64: string;
  royalKeyHex: string;
  idPhotos: Record<string, string>; // filename -> base64 encrypted file bytes
}

export class BackupService {
  constructor(
    private repo: RoyalRepository,
    private defaultBackupDir: string
  ) {}

  async createBackup(targetDir?: string, passphrase?: string): Promise<{ filePath: string; sizeBytes: number; createdAt: string }> {
    const dir = targetDir?.trim() || this.defaultBackupDir;
    fs.mkdirSync(dir, { recursive: true });

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const tempDbPath = path.join(dir, `.tmp_royal_${stamp}.sqlite`);
    const finalPath = path.join(dir, `RoyalSystem_Backup_${stamp}.rsbak`);

    try {
      await this.repo.db.backup(tempDbPath);
      const dbBytes = fs.readFileSync(tempDbPath);
      const dbSha256 = crypto.createHash('sha256').update(dbBytes).digest('hex');

      const idPhotosDir = path.join(this.repo.vaultDir, 'id_photos');
      const idPhotos: Record<string, string> = {};
      if (fs.existsSync(idPhotosDir)) {
        for (const f of fs.readdirSync(idPhotosDir)) {
          const full = path.join(idPhotosDir, f);
          if (fs.statSync(full).isFile()) {
            idPhotos[f] = fs.readFileSync(full).toString('base64');
          }
        }
      }

      const payload: BackupPayload = {
        format: 'royal-backup-v1',
        createdAt: new Date().toISOString(),
        dbSha256,
        dbBase64: dbBytes.toString('base64'),
        royalKeyHex: this.repo.masterKey.toString('hex'),
        idPhotos,
      };

      const key = derivePortableBackupKey(passphrase);
      const encrypted = encryptBuffer(Buffer.from(JSON.stringify(payload), 'utf8'), key);
      fs.writeFileSync(finalPath, encrypted);

      return {
        filePath: finalPath,
        sizeBytes: encrypted.length,
        createdAt: payload.createdAt,
      };
    } finally {
      if (fs.existsSync(tempDbPath)) {
        fs.unlinkSync(tempDbPath);
      }
    }
  }

  restoreBackup(backupFilePath: string, passphrase?: string): { restoredAt: string; idPhotosRestored: number } {
    if (!fs.existsSync(backupFilePath)) {
      throw new Error('ملف النسخة الاحتياطية غير موجود');
    }

    const encrypted = fs.readFileSync(backupFilePath);
    const key = derivePortableBackupKey(passphrase);
    let payload: BackupPayload;
    try {
      const plain = decryptBuffer(encrypted, key);
      payload = JSON.parse(plain.toString('utf8')) as BackupPayload;
    } catch {
      throw new Error('فشل فك تشفير النسخة الاحتياطية — تأكد من سلامة الملف أو كلمة المرور');
    }

    if (payload.format !== 'royal-backup-v1' || !payload.dbBase64) {
      throw new Error('صيغة النسخة الاحتياطية غير مدعومة');
    }

    const dbBytes = Buffer.from(payload.dbBase64, 'base64');
    const actualSha = crypto.createHash('sha256').update(dbBytes).digest('hex');
    if (actualSha !== payload.dbSha256) {
      throw new Error('فشل التحقق من سلامة البيانات (Checksum Mismatch)');
    }

    // Close DB, remove WAL/SHM files, restore DB & key & encrypted ID photos, reopen
    this.repo.close();
    for (const suffix of ['', '-wal', '-shm']) {
      const p = `${this.repo.dbPath}${suffix}`;
      if (fs.existsSync(p)) fs.unlinkSync(p);
    }

    fs.mkdirSync(path.dirname(this.repo.dbPath), { recursive: true });
    fs.writeFileSync(this.repo.dbPath, dbBytes);

    if (payload.royalKeyHex) {
      fs.mkdirSync(this.repo.vaultDir, { recursive: true });
      fs.writeFileSync(path.join(this.repo.vaultDir, 'royal.key'), payload.royalKeyHex, { mode: 0o600 });
    }

    const idPhotosDir = path.join(this.repo.vaultDir, 'id_photos');
    fs.mkdirSync(idPhotosDir, { recursive: true });
    let count = 0;
    for (const [fname, b64] of Object.entries(payload.idPhotos || {})) {
      const safeName = path.basename(fname);
      fs.writeFileSync(path.join(idPhotosDir, safeName), Buffer.from(b64, 'base64'), { mode: 0o600 });
      count++;
    }

    this.repo.reopen();
    return { restoredAt: new Date().toISOString(), idPhotosRestored: count };
  }

  listBackups(targetDir?: string): Array<{ fileName: string; filePath: string; sizeBytes: number; modifiedAt: string }> {
    const dir = targetDir?.trim() || this.defaultBackupDir;
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.rsbak'))
      .map((f) => {
        const full = path.join(dir, f);
        const st = fs.statSync(full);
        return {
          fileName: f,
          filePath: full,
          sizeBytes: st.size,
          modifiedAt: st.mtime.toISOString(),
        };
      })
      .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  }
}
