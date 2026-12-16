import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let db: Record<string, string> | undefined;

const SUFFIXES =
  /[,.]?\s+(inc|incorporated|corp|corporation|co|company|ltd|limited|llc|gmbh|ag|sa|s\.a|bv|b\.v|plc|pte|technologies|technology|tech|electronics|communication|communications|mobile communications|semiconductor|international|holdings|group)\.?(?=\s|,|$)/gi;

/** "SAMSUNG ELECTRO-MECHANICS(THAILAND)" -> "Samsung Electro-Mechanics", "Apple, Inc." -> "Apple". */
export function cleanVendorName(raw: string): string {
  let name = raw.split('\n')[0]!.replace(/\(.*?\)/g, '').trim();
  for (let i = 0; i < 4; i++) name = name.replace(SUFFIXES, '').replace(/[,.\s]+$/, '').trim();
  if (name === name.toUpperCase() && name.length > 4) {
    name = name.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (m) => m.toUpperCase());
  }
  return name;
}

/**
 * Phones randomize their MAC per network ("Private Wi-Fi address"); such MACs
 * have the "locally administered" bit set and no real vendor behind them.
 */
export function isRandomizedMac(mac: string): boolean {
  const second = Number.parseInt(mac.replace(/[:-]/g, '').slice(0, 2), 16);
  return (second & 0b10) !== 0;
}

export function lookupVendor(mac: string): string | undefined {
  db ??= require('oui-data') as Record<string, string>;
  const prefix = mac.replace(/[:-]/g, '').slice(0, 6).toUpperCase();
  const raw = db[prefix];
  return raw ? cleanVendorName(raw) : undefined;
}
