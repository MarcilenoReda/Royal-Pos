import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const SCRYPT_KEYLEN = 64;
const GCM_IV_LEN = 12;
const GCM_TAG_LEN = 16;

export function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, SCRYPT_KEYLEN).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPin(pin: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hashHex] = parts;
  const expectedBuf = Buffer.from(hashHex, 'hex');
  const actualBuf = crypto.scryptSync(pin, salt, SCRYPT_KEYLEN);
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function getOrCreateMasterKey(secureDir: string): Buffer {
  fs.mkdirSync(secureDir, { recursive: true });
  const keyPath = path.join(secureDir, 'royal.key');
  if (fs.existsSync(keyPath)) {
    const raw = fs.readFileSync(keyPath, 'utf8').trim();
    const buf = Buffer.from(raw, 'hex');
    if (buf.length === 32) return buf;
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, key.toString('hex'), { mode: 0o600 });
  return key;
}

export function encryptBuffer(plain: Buffer, key: Buffer): Buffer {
  const iv = crypto.randomBytes(GCM_IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]);
}

export function decryptBuffer(payload: Buffer, key: Buffer): Buffer {
  if (payload.length < GCM_IV_LEN + GCM_TAG_LEN) {
    throw new Error('ملف مشفر غير صالح');
  }
  const iv = payload.subarray(0, GCM_IV_LEN);
  const tag = payload.subarray(GCM_IV_LEN, GCM_IV_LEN + GCM_TAG_LEN);
  const ciphertext = payload.subarray(GCM_IV_LEN + GCM_TAG_LEN);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function encryptDataUrlToFile(dataUrl: string, targetPath: string, key: Buffer): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const encrypted = encryptBuffer(Buffer.from(dataUrl, 'utf8'), key);
  fs.writeFileSync(targetPath, encrypted, { mode: 0o600 });
}

export function decryptFileToDataUrl(sourcePath: string, key: Buffer): string {
  const payload = fs.readFileSync(sourcePath);
  const plain = decryptBuffer(payload, key);
  return plain.toString('utf8');
}
