import {
  BaseRouterDriver,
  normalizeHost,
  parseMac,
  RouterError,
  toNumber,
  type Band,
  type Capability,
  type ConnectedDevice,
  type ConnectionType,
  type RouterCredentials,
  type RouterInfo,
  type WanStatus,
  type WifiRadio,
} from '@routerpilot/core';
import { AsusClient } from './client.js';

export interface AsusOptions extends RouterCredentials {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

type Obj = Record<string, unknown>;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : undefined);

/** Interfaces the firmware may have: up to three radios, each with a main and up to three guest networks. */
const UNITS = [0, 1, 2];
const GUESTS = [1, 2, 3];

/** `wl_unit` -> band. "nband" is 2 for 2.4 GHz, 1 for 5 GHz and 4 for 6 GHz. */
function bandOf(unit: number, nband: string | undefined): Band | undefined {
  if (nband === '2') return '2.4GHz';
  if (nband === '1') return '5GHz';
  if (nband === '4') return undefined; // 6 GHz is not modelled yet
  return unit === 0 ? '2.4GHz' : '5GHz';
}

/** "6", "36/80", "1l", "0" (auto) -> channel number. */
function channelOf(chanspec: string | undefined): number | undefined {
  const n = Number.parseInt(chanspec ?? '', 10);
  return n > 0 ? n : undefined;
}

/**
 * ASUS routers running AsusWRT (stock and Merlin) through the web UI's own API.
 * Read-only plus reboot until the write paths are confirmed on real hardware.
 */
export class AsusDriver extends BaseRouterDriver {
  readonly capabilities: readonly Capability[] = ['info', 'wan', 'devices', 'radios', 'reboot', 'raw'];
  private readonly client: AsusClient;

  constructor(options: AsusOptions) {
    super();
    this.client = new AsusClient({
      host: normalizeHost(options.host),
      username: options.username || 'admin',
      password: options.password,
      timeoutMs: options.timeoutMs,
      fetch: options.fetch,
    });
  }

  override async connect(): Promise<void> {
    await this.client.nvram(['productid']);
  }

  override async disconnect(): Promise<void> {
    await this.client.logout();
  }

  override async getInfo(): Promise<RouterInfo> {
    const v = await this.client.nvram(['productid', 'model', 'firmver', 'buildno', 'extendno']);
    const firmware = [v.firmver, v.buildno].filter(Boolean).join('.');
    return {
      vendor: 'ASUS',
      model: v.productid || v.model || 'ASUS router',
      firmwareVersion: firmware ? `${firmware}${v.extendno ? `_${v.extendno}` : ''}` : undefined,
    };
  }

  override async getWan(): Promise<WanStatus> {
    const v = await this.client.nvram(['wan0_state_t', 'wan0_ipaddr', 'wan0_gateway', 'wan0_proto']);
    // wan0_state_t: 2 is "connected", 0 and 1 are initialising or connecting, 4 is "disconnected".
    const connected = v.wan0_state_t === '2';
    const proto = v.wan0_proto;
    return {
      connected,
      ip: connected && v.wan0_ipaddr && v.wan0_ipaddr !== '0.0.0.0' ? v.wan0_ipaddr : undefined,
      gateway: connected && v.wan0_gateway && v.wan0_gateway !== '0.0.0.0' ? v.wan0_gateway : undefined,
      type: proto === 'pppoe' ? 'pppoe' : proto === 'static' ? 'static' : proto === 'dhcp' ? 'dhcp' : undefined,
    };
  }

  override async getDevices(): Promise<ConnectedDevice[]> {
    const answer = await this.client.hooks(['get_clientlist()']);
    const list = (answer.get_clientlist ?? {}) as Obj;
    const devices: ConnectedDevice[] = [];
    for (const [key, value] of Object.entries(list)) {
      // The list also carries bookkeeping entries ("maclist", "ClientAPILevel"): real clients are objects.
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const c = value as Obj;
      const mac = parseMac(str(c.mac) ?? key);
      if (!mac) continue;
      if (str(c.isOnline) === '0') continue;
      if (str(c.isGateway) === '1') continue;
      devices.push({
        mac,
        ip: str(c.ip),
        hostname: str(c.nickName) ?? str(c.name),
        connection: connectionOf(str(c.isWL)),
      });
    }
    return devices;
  }

  override async getRadios(): Promise<WifiRadio[]> {
    const names = UNITS.flatMap((u) => [
      `wl${u}_ssid`,
      `wl${u}_radio`,
      `wl${u}_chanspec`,
      `wl${u}_nband`,
      ...GUESTS.flatMap((g) => [`wl${u}.${g}_ssid`, `wl${u}.${g}_bss_enabled`]),
    ]);
    const v = await this.client.nvram(names);
    const radios: WifiRadio[] = [];
    for (const u of UNITS) {
      const band = bandOf(u, v[`wl${u}_nband`]);
      if (!band || !v[`wl${u}_ssid`]) continue;
      const channel = channelOf(v[`wl${u}_chanspec`]);
      radios.push({
        id: `wl${u}`,
        band,
        guest: false,
        enabled: v[`wl${u}_radio`] !== '0',
        ssid: v[`wl${u}_ssid`],
        channel,
        autoChannel: !channel,
      });
      for (const g of GUESTS) {
        const ssid = v[`wl${u}.${g}_ssid`];
        if (!ssid) continue;
        radios.push({ id: `wl${u}.${g}`, band, guest: true, enabled: v[`wl${u}.${g}_bss_enabled`] === '1', ssid, channel, autoChannel: !channel });
      }
    }
    return radios;
  }

  override async reboot(): Promise<void> {
    try {
      await this.client.apply({ action_mode: 'apply', rc_service: 'reboot' });
    } catch (err) {
      // The router drops the connection as it restarts.
      if (!(err instanceof RouterError)) throw err;
    }
  }

  /** `raw("nvram_get(wl0_ssid)")` or `raw("get_clientlist()")`: any hook, to see what a firmware answers. */
  async raw(name: string): Promise<unknown> {
    if (!/^[a-z0-9_]+\([a-z0-9_.]*\)$/i.test(name)) throw new RouterError('Use a hook such as get_clientlist() or nvram_get(productid)');
    return this.client.hooks([name]);
  }
}

/** `isWL`: 0 is wired, 1 is 2.4 GHz, 2 and 3 are the 5 GHz radios. */
function connectionOf(isWL: string | undefined): ConnectionType {
  const n = toNumber(isWL);
  if (n === 0) return 'wired';
  if (n === 1) return 'wifi-2.4';
  if (n !== undefined && n >= 2) return 'wifi-5';
  return 'unknown';
}
