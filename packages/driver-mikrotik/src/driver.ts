import {
  BaseRouterDriver,
  bandFromFrequency,
  channelFromFrequency,
  normalizeHost,
  parseMac,
  RouterError,
  RouterUnreachableError,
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
import { RestClient, RestError } from './rest.js';

export interface MikroTikOptions extends RouterCredentials {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

type Row = Record<string, string>;

const isTrue = (v: string | undefined) => v === 'true' || v === 'yes';

/** "123,456" is "sent,received" in RouterOS registration tables. */
function pair(value: string | undefined): [number | undefined, number | undefined] {
  if (!value) return [undefined, undefined];
  const [a, b] = value.split(',');
  return [toNumber(a), toNumber(b)];
}

/** "2ghz-onlyn", "5ghz-a/n/ac", "5ghz-ax" -> band. */
function bandFromName(value: string | undefined): Band | undefined {
  if (!value) return undefined;
  if (/^5/.test(value)) return '5GHz';
  if (/^2/.test(value)) return '2.4GHz';
  return undefined;
}

/**
 * MikroTik RouterOS 7 through its REST API. Read-only on purpose (devices,
 * radios, WAN, reboot) until the write paths are confirmed on real hardware.
 * Supports both Wi-Fi stacks: the `wifi` package (7.13+) and the legacy `wireless` one.
 */
export class MikroTikDriver extends BaseRouterDriver {
  readonly capabilities: readonly Capability[] = ['info', 'wan', 'devices', 'radios', 'reboot', 'raw'];
  private readonly client: RestClient;

  constructor(options: MikroTikOptions) {
    super();
    this.client = new RestClient({
      host: normalizeHost(options.host),
      username: options.username || 'admin',
      password: options.password,
      timeoutMs: options.timeoutMs,
      fetch: options.fetch,
    });
  }

  override async connect(): Promise<void> {
    await this.client.get('/system/identity');
  }

  override async getInfo(): Promise<RouterInfo> {
    const r = await this.client.get<Row>('/system/resource');
    const board = await this.optional(() => this.client.get<Row>('/system/routerboard'));
    return {
      vendor: 'MikroTik',
      model: board?.model || r['board-name'] || 'RouterOS',
      firmwareVersion: r.version ? `RouterOS ${r.version}` : undefined,
    };
  }

  override async getWan(): Promise<WanStatus> {
    const routes = await this.client.get('/ip/route?dst-address=0.0.0.0/0');
    const active = routes
      .filter((r) => isTrue(r.active) || (r.active === undefined && !isTrue(r.disabled)))
      .sort((a, b) => (toNumber(a.distance) ?? 255) - (toNumber(b.distance) ?? 255))[0];
    if (!active) return { connected: false };

    const dhcp = (await this.optional(() => this.client.get('/ip/dhcp-client')))?.find((c) => c.status === 'bound');
    if (dhcp) return { connected: true, ip: stripMask(dhcp.address), gateway: gatewayOf(active), type: 'dhcp' };

    const ppp = (await this.optional(() => this.client.get('/interface/pppoe-client')))?.find((c) => isTrue(c.running));
    if (ppp) {
      const addr = (await this.optional(() => this.client.get(`/ip/address?interface=${encodeURIComponent(ppp.name ?? '')}`)))?.[0];
      return { connected: true, ip: stripMask(addr?.address) ?? ppp['local-address'], gateway: gatewayOf(active), type: 'pppoe' };
    }
    return { connected: true, gateway: gatewayOf(active), type: 'static' };
  }

  override async getDevices(): Promise<ConnectedDevice[]> {
    const [wifiBands, wanInterfaces, leases] = await Promise.all([this.interfaceBands(), this.wanInterfaces(), this.leases()]);
    const devices = new Map<string, ConnectedDevice>();

    const registrations = [
      ...((await this.optional(() => this.client.get('/interface/wifi/registration-table'))) ?? []),
      ...((await this.optional(() => this.client.get('/interface/wireless/registration-table'))) ?? []),
    ];
    for (const reg of registrations) {
      const mac = parseMac(reg['mac-address']);
      if (!mac) continue;
      const iface = reg.interface ?? '';
      const info = wifiBands.get(iface);
      const band = info?.band ?? bandFromName(reg.band) ?? (/5/.test(iface) ? '5GHz' : '2.4GHz');
      const [sentPackets, receivedPackets] = pair(reg.packets);
      const [sentBytes, receivedBytes] = pair(reg.bytes);
      devices.set(mac, {
        mac,
        connection: connectionOf(band, info?.guest ?? false),
        packetsSent: sentPackets ?? toNumber(reg['tx-packets']),
        packetsReceived: receivedPackets ?? toNumber(reg['rx-packets']),
        totalBytes:
          sentBytes !== undefined || receivedBytes !== undefined
            ? (sentBytes ?? 0) + (receivedBytes ?? 0)
            : toNumber(reg['tx-bytes']) !== undefined || toNumber(reg['rx-bytes']) !== undefined
              ? (toNumber(reg['tx-bytes']) ?? 0) + (toNumber(reg['rx-bytes']) ?? 0)
              : undefined,
      });
    }

    // Wired devices: the ARP table, minus the WAN side and dead entries.
    const arp = (await this.optional(() => this.client.get('/ip/arp'))) ?? [];
    for (const entry of arp) {
      const mac = parseMac(entry['mac-address']);
      if (!mac || wanInterfaces.has(entry.interface ?? '')) continue;
      if (entry.status && !['reachable', 'stale', 'delay', 'permanent'].includes(entry.status)) continue;
      if (isTrue(entry.disabled) || isTrue(entry.invalid)) continue;
      const known = devices.get(mac);
      if (known) known.ip ??= entry.address;
      else devices.set(mac, { mac, ip: entry.address, connection: 'wired' });
    }
    if (!arp.length) {
      for (const lease of leases.values()) if (!devices.has(lease.mac)) devices.set(lease.mac, { mac: lease.mac, connection: 'unknown' });
    }

    for (const device of devices.values()) {
      const lease = leases.get(device.mac);
      device.ip ??= lease?.ip;
      device.hostname = lease?.hostname;
    }
    return [...devices.values()];
  }

  override async getRadios(): Promise<WifiRadio[]> {
    const wifi = await this.optional(() => this.client.get('/interface/wifi'));
    if (wifi) return wifi.map((r) => this.fromWifi(r));
    const legacy = (await this.optional(() => this.client.get('/interface/wireless'))) ?? [];
    return legacy.map((r) => this.fromLegacy(r));
  }

  override async reboot(): Promise<void> {
    try {
      await this.client.post('/system/reboot');
    } catch (err) {
      // RouterOS closes the connection as it goes down.
      if (!(err instanceof RouterUnreachableError)) throw err;
    }
  }

  /** `raw("/ip/arp")`: any REST path, for debugging new RouterOS versions. */
  async raw(name: string): Promise<unknown> {
    if (!name.startsWith('/')) throw new RouterError('Use a RouterOS menu path, e.g. /ip/arp or /interface/wifi');
    return this.client.get(name);
  }

  // ---- helpers ------------------------------------------------------------

  private async optional<T>(fn: () => Promise<T>): Promise<T | undefined> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof RestError && err.missing) return undefined;
      throw err;
    }
  }

  private fromWifi(r: Row): WifiRadio {
    const freqRaw = r['channel.frequency'] ?? r.frequency;
    const freq = toNumber(freqRaw?.split(',')[0]);
    const band = bandFromName(r['channel.band'] ?? r.band) ?? (freq ? bandFromFrequency(freq) : undefined) ?? '2.4GHz';
    return {
      id: r['.id'] ?? r.name ?? '',
      band,
      guest: isGuest(r),
      enabled: !isTrue(r.disabled),
      ssid: r['configuration.ssid'] ?? r.ssid,
      channel: freq ? channelFromFrequency(freq) : undefined,
      autoChannel: !freq,
      bandwidth: r['channel.width'],
    };
  }

  private fromLegacy(r: Row): WifiRadio {
    const freq = toNumber(r.frequency);
    return {
      id: r['.id'] ?? r.name ?? '',
      band: bandFromName(r.band) ?? (freq ? bandFromFrequency(freq) : undefined) ?? '2.4GHz',
      guest: isGuest(r),
      enabled: !isTrue(r.disabled),
      ssid: r.ssid,
      channel: freq ? channelFromFrequency(freq) : undefined,
      autoChannel: r.frequency === 'auto' || !freq,
      bandwidth: r['channel-width'],
    };
  }

  /** interface name -> band and guest flag, from whichever Wi-Fi stack is installed. */
  private async interfaceBands(): Promise<Map<string, { band: Band; guest: boolean }>> {
    const map = new Map<string, { band: Band; guest: boolean }>();
    // Registrations refer to interface names, so read the interface lists directly.
    const lists = [
      (await this.optional(() => this.client.get('/interface/wifi'))) ?? [],
      (await this.optional(() => this.client.get('/interface/wireless'))) ?? [],
    ].flat();
    for (const r of lists) {
      if (!r.name) continue;
      const radio = r['configuration.ssid'] !== undefined || r['channel.band'] !== undefined ? this.fromWifi(r) : this.fromLegacy(r);
      map.set(r.name, { band: radio.band, guest: radio.guest });
    }
    return map;
  }

  private async wanInterfaces(): Promise<Set<string>> {
    const names = new Set<string>();
    for (const c of (await this.optional(() => this.client.get('/ip/dhcp-client'))) ?? []) if (c.interface) names.add(c.interface);
    for (const c of (await this.optional(() => this.client.get('/interface/pppoe-client'))) ?? []) {
      if (c.name) names.add(c.name);
      if (c.interface) names.add(c.interface);
    }
    return names;
  }

  private async leases(): Promise<Map<string, { mac: string; ip?: string; hostname?: string }>> {
    const map = new Map<string, { mac: string; ip?: string; hostname?: string }>();
    for (const l of (await this.optional(() => this.client.get('/ip/dhcp-server/lease'))) ?? []) {
      const mac = parseMac(l['mac-address']);
      if (!mac || (l.status && l.status !== 'bound') || isTrue(l.disabled)) continue;
      map.set(mac, { mac, ip: l['active-address'] || l.address, hostname: l['host-name'] || undefined });
    }
    return map;
  }
}

function isGuest(r: Row): boolean {
  return /guest|гост/i.test(`${r.name ?? ''} ${r.ssid ?? ''} ${r['configuration.ssid'] ?? ''}`);
}

function stripMask(address: string | undefined): string | undefined {
  return address?.split('/')[0];
}

function gatewayOf(route: Row): string | undefined {
  const gw = route.gateway ?? route['immediate-gw'];
  return gw && !gw.includes('%') && /^\d+\.\d+\.\d+\.\d+$/.test(gw) ? gw : undefined;
}

function connectionOf(band: Band, guest: boolean): ConnectionType {
  if (guest) return band === '5GHz' ? 'guest-5' : 'guest-2.4';
  return band === '5GHz' ? 'wifi-5' : 'wifi-2.4';
}
