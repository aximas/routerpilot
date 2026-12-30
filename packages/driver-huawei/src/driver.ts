import {
  BaseRouterDriver,
  normalizeHost,
  parseMac,
  RouterError,
  type Capability,
  type ConnectedDevice,
  type ConnectionType,
  type RouterCredentials,
  type RouterInfo,
} from '@routerpilot/core';
import { HuaweiClient } from './client.js';

export interface HuaweiOptions extends RouterCredentials {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export const DEVICES_PAGE = '/html/bbsp/common/GetLanUserDevInfo.asp';
export const INFO_PAGE = '/html/ssmp/deviceinfo/deviceinfo.asp';

/** `\x41\x42` and `\u0041` escapes the firmware puts inside JavaScript strings. */
function unescapeJs(s: string): string {
  return s.replace(/\\x([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))).replace(/\\u([0-9a-f]{4})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

/** The arguments of every `new Name("a","b",...)` call on the page. */
export function parseCalls(page: string, name: string): string[][] {
  const calls: string[][] = [];
  const call = new RegExp(`new\\s+${name}\\s*\\(([^)]*)\\)`, 'g');
  for (const m of page.matchAll(call)) {
    const args = [...(m[1] ?? '').matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g)].map((a) => unescapeJs(a[1] ?? a[2] ?? ''));
    calls.push(args);
  }
  return calls;
}

/** `SSID1`-`SSID4` are the 2.4 GHz networks and `SSID5`-`SSID8` the 5 GHz ones on these terminals; `LAN1`-`LAN4` are the ports. */
function connectionOf(port: string | undefined, portType: string | undefined): ConnectionType {
  const text = `${port ?? ''} ${portType ?? ''}`;
  const ssid = /SSID\s*(\d)/i.exec(text);
  if (ssid) return Number(ssid[1]) >= 5 ? 'wifi-5' : 'wifi-2.4';
  if (/wifi|wlan|wireless/i.test(text)) return 'unknown';
  if (/LAN\s*\d|ethernet|eth/i.test(text)) return 'wired';
  return 'unknown';
}

/**
 * Huawei EchoLife GPON terminals (HG8145V5, EG8145V5 and relatives) through their web UI.
 * Read-only: who is connected, and what the terminal is. Nothing here changes the terminal.
 */
export class HuaweiDriver extends BaseRouterDriver {
  readonly capabilities: readonly Capability[] = ['info', 'devices', 'raw'];
  private readonly client: HuaweiClient;

  constructor(options: HuaweiOptions) {
    super();
    this.client = new HuaweiClient({
      host: normalizeHost(options.host),
      username: options.username || 'root',
      password: options.password,
      timeoutMs: options.timeoutMs,
      fetch: options.fetch,
    });
  }

  override async connect(): Promise<void> {
    await this.client.login();
  }

  override async disconnect(): Promise<void> {
    await this.client.logout();
  }

  override async getInfo(): Promise<RouterInfo> {
    // Sign in first so a wrong password is reported here, before the panel saves the router.
    const info = await this.client.page(INFO_PAGE).catch((err) => {
      if (err instanceof RouterError && err.code === 404) return '';
      throw err;
    });
    const model = (await this.client.productName()) ?? /\b([HE]G\d{4}[A-Z0-9]*)\b/.exec(info)?.[1] ?? 'Huawei terminal';
    return { vendor: 'Huawei', model, firmwareVersion: /\bV\d+R\d+C\d+[A-Za-z0-9]*\b/.exec(info)?.[0] };
  }

  override async getDevices(): Promise<ConnectedDevice[]> {
    const page = await this.client.page(DEVICES_PAGE);
    const devices = new Map<string, ConnectedDevice>();
    for (const args of parseCalls(page, 'USERDevice')) {
      // Order on these firmwares: domain, IP, MAC, port, IP type, status, port type, lease time, host name.
      const mac = parseMac(args.find((a) => /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(a)));
      if (!mac) continue;
      if (args.some((a) => /^(offline|inactive)$/i.test(a))) continue;
      const ip = args.find((a) => /^\d{1,3}(\.\d{1,3}){3}$/.test(a));
      const host = args[8]?.trim();
      devices.set(mac, { mac, ip, hostname: host || undefined, connection: connectionOf(args[3], args[6]) });
    }
    return [...devices.values()];
  }

  /** `raw("/html/bbsp/common/GetLanUserDevInfo.asp")`: the page as the terminal sends it, to see what a firmware answers. */
  async raw(name: string): Promise<unknown> {
    if (!/^\/[a-z0-9_\-/]+\.asp$/i.test(name)) throw new RouterError('Use the path of a page, such as /html/bbsp/common/GetLanUserDevInfo.asp');
    return this.client.page(name);
  }
}
