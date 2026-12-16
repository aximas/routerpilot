/**
 * Crypto used by the TP-Link "cgi_gdpr" web UI (Archer C50, TL-WR841N and relatives).
 *
 * The router hands out a 512-bit RSA public key. The browser invents an
 * AES-128-CBC key/iv, encrypts every request body with AES and signs it with
 * RSA. We implement RSA by hand with BigInt: the keys are tiny (512 bit),
 * and OpenSSL 3 refuses keys this short.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt } from 'node:crypto';

/** "pkcs1" = PKCS#1 v1.5 padding (Archer C50); "raw" = zero-padded block (TL-WR841N). */
export type RsaMode = 'pkcs1' | 'raw';

export function md5Hex(text: string): string {
  return createHash('md5').update(text, 'utf8').digest('hex');
}

export function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n;
  let b = base % modulus;
  let e = exponent;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % modulus;
    e >>= 1n;
    b = (b * b) % modulus;
  }
  return result;
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return hex ? BigInt(`0x${hex}`) : 0n;
}

function keySizeBytes(n: bigint): number {
  return Math.ceil(n.toString(16).length / 2);
}

/** Encrypts one block and returns it as fixed-width hex, exactly like tpEncrypt.js does. */
export function rsaEncryptBlock(plain: string, nHex: string, eHex: string, mode: RsaMode): string {
  const n = BigInt(`0x${nHex}`);
  const e = BigInt(`0x${eHex}`);
  const k = keySizeBytes(n);
  const data = Buffer.from(plain, 'utf8');

  let block: Buffer;
  if (mode === 'raw') {
    if (data.length > k) throw new Error('RSA block too long');
    block = Buffer.alloc(k);
    data.copy(block, 0);
  } else {
    if (data.length > k - 11) throw new Error('RSA block too long for PKCS#1 v1.5');
    // 0x00 0x02 <non-zero random padding> 0x00 <data>
    const psLen = k - data.length - 3;
    const ps = Buffer.alloc(psLen);
    for (let i = 0; i < psLen; i++) ps[i] = randomInt(1, 256);
    block = Buffer.concat([Buffer.from([0x00, 0x02]), ps, Buffer.from([0x00]), data]);
  }

  const c = modPow(bytesToBigInt(block), e, n);
  return c.toString(16).padStart(k * 2, '0');
}

export function rsaEncryptChunked(plain: string, nHex: string, eHex: string, mode: RsaMode): string {
  const k = keySizeBytes(BigInt(`0x${nHex}`));
  const chunk = mode === 'raw' ? k : k - 11;
  let out = '';
  for (let i = 0; i < plain.length; i += chunk) {
    out += rsaEncryptBlock(plain.slice(i, i + chunk), nHex, eHex, mode);
  }
  return out;
}

/** The web UI builds key and iv as 16 decimal digits (timestamp + random); we do the same. */
export function makeAesParam(): string {
  const digits = `${Date.now()}${randomInt(100_000_000, 999_999_999)}`;
  return digits.slice(0, 16);
}

export function aesEncrypt(plain: string, key: string, iv: string): string {
  const cipher = createCipheriv('aes-128-cbc', Buffer.from(key, 'utf8'), Buffer.from(iv, 'utf8'));
  return Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]).toString('base64');
}

export function aesDecrypt(b64: string, key: string, iv: string): string {
  const decipher = createDecipheriv('aes-128-cbc', Buffer.from(key, 'utf8'), Buffer.from(iv, 'utf8'));
  return Buffer.concat([decipher.update(Buffer.from(b64.trim(), 'base64')), decipher.final()]).toString('utf8');
}

/** Only used by the emulator and tests. */
export function randomHex(bytes: number): string {
  return randomBytes(bytes).toString('hex');
}
