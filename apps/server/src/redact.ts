/**
 * Makes a router answer safe to paste into a public bug report. The goal is to keep
 * the shape (field names, types, counts, which values are empty) and drop what
 * identifies the home: network names, device names, addresses, keys.
 */

export interface RedactOptions {
  /** Literal strings to remove wherever they occur: the router's address, the login. */
  secrets?: string[];
}

const MAC = /\b[0-9a-f]{2}([:-])[0-9a-f]{2}(?:\1[0-9a-f]{2}){4}\b/gi;
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const IPV6 = /\b(?:[0-9a-f]{0,4}:){3,7}[0-9a-f]{0,4}\b/gi;

/** Field names whose values identify people or open the network. Compared without punctuation, lower case. */
const SENSITIVE_KEY = /ssid|psk|passw|passphrase|pwd|secret|token|serial|cookie|hostname|nickname|e?mail|key$|keys$|pin$|private|identity|^(name|description|comment|login|user|username|sn|label|alias|note|devicename|servicetag|data)$/;
/** Version numbers look like IPv4 addresses ("3.0.0.4"): leave those fields alone. */
const VERSION_KEY = /ver|release|build|title|firm|extend/;
/** Interface names say which band a thing is; they carry no private information. */
const INTERFACE_NAME = /^(wifi|wlan|wl|ether|bridge|lan|wan|ppp|sfp|WifiMaster|GigabitEthernet|eth|br|ath|ra|rai|phy|guest)[-\w./]*$/i;

const MAX_STRING = 300;
const MAX_ITEMS = 5;
const MAX_BLOCK = 8000;

const normalizeKey = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, '');

const isPrivateIp = (ip: string) => /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);

export class Redactor {
  private readonly macs = new Map<string, string>();
  private readonly ips = new Map<string, string>();
  private readonly secrets: RegExp[];

  constructor(options: RedactOptions = {}) {
    this.secrets = (options.secrets ?? [])
      .filter((s) => s.length >= 3)
      .map((s) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'));
  }

  /** Text with addresses replaced. The same address always gets the same placeholder, so cross-references survive. */
  text(input: string, keepIps = false): string {
    let out = input;
    for (const re of this.secrets) out = out.replace(re, '<router>');
    out = out.replace(MAC, (m) => this.mac(m));
    if (!keepIps) out = out.replace(IPV4, (m) => this.ip(m));
    out = out.replace(IPV6, (m) => (m.split(':').length > 4 ? '<ipv6>' : m));
    return out;
  }

  /** A JSON-like value, cleaned recursively and cut to a size that fits in an issue. */
  value(input: unknown, key = ''): unknown {
    const k = normalizeKey(key);
    if (typeof input === 'string') {
      if (SENSITIVE_KEY.test(k) && input !== '' && !(k === 'name' && INTERFACE_NAME.test(input))) {
        return k === 'data' ? fileSummary(input) : '<redacted>';
      }
      const cut = input.length > MAX_STRING ? `${input.slice(0, MAX_STRING)}…` : input;
      return this.text(cut, VERSION_KEY.test(k));
    }
    if (typeof input === 'number' && SENSITIVE_KEY.test(k) && k !== 'data') return '<redacted>';
    if (Array.isArray(input)) {
      const items = input.slice(0, MAX_ITEMS).map((v) => this.value(v, key));
      if (input.length > MAX_ITEMS) items.push(`… ${input.length - MAX_ITEMS} more`);
      return items;
    }
    if (input && typeof input === 'object') {
      const out: Record<string, unknown> = {};
      for (const [name, v] of Object.entries(input as Record<string, unknown>)) out[this.text(name)] = this.value(v, name);
      return out;
    }
    return input;
  }

  /** Pretty JSON of `value()`, never longer than one issue comment can reasonably hold. */
  json(input: unknown): string {
    const text = JSON.stringify(this.value(input), null, 2) ?? 'null';
    return text.length > MAX_BLOCK ? `${text.slice(0, MAX_BLOCK)}\n… (${text.length - MAX_BLOCK} more characters)` : text;
  }

  private mac(m: string): string {
    const sep = m.includes('-') ? '-' : ':';
    const parts = m.toLowerCase().split(/[:-]/);
    const known = this.macs.get(parts.join(':'));
    if (known) return known.replace(/:/g, sep);
    // The first three bytes name the maker, which is what a maintainer needs; the rest names the device.
    const placeholder = `${parts.slice(0, 3).join(':')}:xx:xx:${String(this.macs.size + 1).padStart(2, '0')}`;
    this.macs.set(parts.join(':'), placeholder);
    return placeholder.replace(/:/g, sep);
  }

  private ip(m: string): string {
    const octets = m.split('.').map(Number);
    if (octets.some((o) => o > 255)) return m; // "3.0.0.400" is not an address
    const known = this.ips.get(m);
    if (known) return known;
    const placeholder = isPrivateIp(m) ? `${octets.slice(0, 3).join('.')}.x${this.ips.size + 1}` : `<public-ip-${this.ips.size + 1}>`;
    this.ips.set(m, placeholder);
    return placeholder;
  }
}

/** Router files (ARP table, DHCP leases) are full of names: keep only their shape. */
function fileSummary(text: string): string {
  const lines = text.split('\n').filter((l) => l.trim());
  const columns = Math.max(0, ...lines.map((l) => l.trim().split(/\s+/).length));
  return `<file: ${lines.length} lines, up to ${columns} columns>`;
}
