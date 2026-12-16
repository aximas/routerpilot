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
import { RciClient, RciError } from './client.js';

export interface KeeneticOptions extends RouterCredentials {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

type Obj = Record<string, unknown>;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : undefined);
const isTrue = (v: unknown) => v === true || v === 'yes' || v === 'true' || v === 'up';

/** "WifiMaster1/AccessPoint0" -> the 5 GHz radio. Keenetic puts the 2.4 GHz radio first. */
function bandOfInterface(id: string | undefined, hint?: unknown): Band {
  const h = str(hint);
  if (h && /^5/.test(h)) return '5GHz';
  if (h && /^2/.test(h)) return '2.4GHz';
  return /WifiMaster1|5/.test(id ?? '') ? '5GHz' : '2.4GHz';
}

/** Some firmwares answer a list, others an object that wraps it. */
function list(value: unknown, key: string): Obj[] {
  if (Array.isArray(value)) return value as Obj[];
  const inner = (value as Obj | undefined)?.[key];
  if (Array.isArray(inner)) return inner as Obj[];
  if (inner && typeof inner === 'object') return [inner as Obj];
  return [];
}

/**
 * Keenetic (NDMS 3.x/4.x) through its web "rci" API. Read-only plus reboot
 * until the write paths are confirmed on real hardware.
 */
export class KeeneticDriver extends BaseRouterDriver {
  readonly capabilities: readonly Capability[] = ['info', 'wan', 'devices', 'radios', 'reboot', 'raw'];
  private readonly client: RciClient;

  constructor(options: KeeneticOptions) {
    super();
    this.client = new RciClient({
      host: normalizeHost(options.host),
      username: options.username || 'admin',
      password: options.password,
      timeoutMs: options.timeoutMs,
      fetch: options.fetch,
    });
  }

  override async connect(): Promise<void> {
    await this.client.get('show/version');
  }

  override async disconnect(): Promise<void> {
    await this.client.logout();
  }

  override async getInfo(): Promise<RouterInfo> {
    const v = await this.client.get<Obj>('show/version');
    return {
      vendor: 'Keenetic',
      model: str(v.model) ?? str(v.description) ?? 'Keenetic',
      hardwareVersion: str(v.hw_id),
      firmwareVersion: str(v.title) ?? str(v.release),
    };
  }

  override async getWan(): Promise<WanStatus> {
    const interfaces = Object.values((await this.client.get<Record<string, Obj>>('show/interface')) ?? {});
    const wan = interfaces.find((i) => isTrue(i.defaultgw) || (isTrue(i.global) && isTrue(i.connected)));
    if (!wan) return { connected: false };
    const type = /pppoe/i.test(str(wan.type) ?? '') ? 'pppoe' : /pptp|l2tp/i.test(str(wan.type) ?? '') ? 'vpn' : 'dhcp';
    return {
      connected: isTrue(wan.connected) || (isTrue(wan.state) && isTrue(wan.link)),
      ip: str(wan.address),
      gateway: str(wan.gateway) ?? str(wan.remote),
      type,
    };
  }

  override async getDevices(): Promise<ConnectedDevice[]> {
    const hosts = list(await this.client.get('show/ip/hotspot'), 'host');
    const devices: ConnectedDevice[] = [];
    for (const h of hosts) {
      const mac = parseMac(str(h.mac));
      if (!mac) continue;
      // Hosts the router remembers but has not seen lately are not "connected".
      if (h.active !== undefined && !isTrue(h.active)) continue;
      const ap = str(h.ap);
      const ssid = str(h.ssid);
      const rx = toNumber(h.rxbytes);
      const tx = toNumber(h.txbytes);
      devices.push({
        mac,
        ip: str(h.ip),
        hostname: str(h.name) ?? str(h.hostname),
        connection: ap || ssid ? wifi(bandOfInterface(ap)) : 'wired',
        totalBytes: rx !== undefined || tx !== undefined ? (rx ?? 0) + (tx ?? 0) : undefined,
      });
    }
    return devices;
  }

  override async getRadios(): Promise<WifiRadio[]> {
    const interfaces = Object.entries((await this.client.get<Record<string, Obj>>('show/interface')) ?? {});
    const radios: WifiRadio[] = [];
    for (const [id, i] of interfaces) {
      const ssid = str(i.ssid);
      // Access points are the networks people see; the "WifiMaster" entries are the radios behind them.
      if (!/AccessPoint|WifiStation/i.test(str(i.type) ?? '') && !/AccessPoint/i.test(id)) continue;
      if (!ssid) continue;
      const channel = toNumber(i.channel);
      radios.push({
        id,
        band: bandOfInterface(str(i['interface-name']) ?? id, i.band),
        guest: /guest/i.test(`${id} ${str(i.description) ?? ''} ${str(i['interface-name']) ?? ''}`),
        enabled: isTrue(i.state) || isTrue(i.link),
        ssid,
        channel: channel || undefined,
        autoChannel: !channel,
      });
    }
    return radios;
  }

  override async reboot(): Promise<void> {
    try {
      await this.client.post({ system: { reboot: {} } });
    } catch (err) {
      // The router drops the connection as it restarts.
      if (!(err instanceof RciError) && !(err instanceof RouterError)) throw err;
    }
  }

  /** `raw("show/ip/hotspot")`: any read command, to see what a firmware really answers. */
  async raw(name: string): Promise<unknown> {
    if (!/^[a-z0-9/_.-]+$/i.test(name)) throw new RouterError('Use a command path such as show/ip/hotspot or show/interface');
    return this.client.get(name);
  }
}

function wifi(band: Band): ConnectionType {
  return band === '5GHz' ? 'wifi-5' : 'wifi-2.4';
}
