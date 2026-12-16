import {
  BaseRouterDriver,
  bandFromFrequency,
  channelFromFrequency,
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
import { UbusClient, UbusError } from './ubus.js';

export interface OpenWrtOptions extends RouterCredentials {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

interface WirelessInterface {
  section?: string;
  ifname?: string;
  config?: { ssid?: string; mode?: string; network?: string[] | string; disabled?: boolean | string };
}

interface WirelessRadio {
  up?: boolean;
  disabled?: boolean;
  config?: { channel?: string | number; band?: string; htmode?: string; disabled?: boolean | string };
  interfaces?: WirelessInterface[];
}

const truthy = (v: unknown) => v === true || v === '1' || v === 1 || v === 'true';

/**
 * OpenWrt through ubus (the interface LuCI itself uses). Read-only on purpose:
 * it shows devices, radios and the WAN state and can reboot, but never changes
 * Wi-Fi settings until someone confirms that on real hardware.
 */
export class OpenWrtDriver extends BaseRouterDriver {
  readonly capabilities: readonly Capability[] = ['info', 'wan', 'devices', 'radios', 'reboot', 'raw'];
  private readonly client: UbusClient;

  constructor(options: OpenWrtOptions) {
    super();
    this.client = new UbusClient({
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
    const board = await this.client.call<{
      model?: string;
      board_name?: string;
      release?: { distribution?: string; version?: string; description?: string };
    }>('system', 'board');
    return {
      vendor: board.release?.distribution ?? 'OpenWrt',
      model: board.model || board.board_name || 'OpenWrt router',
      firmwareVersion: board.release?.description ?? board.release?.version,
    };
  }

  override async getWan(): Promise<WanStatus> {
    const dump = await this.client.call<{ interface?: Array<Record<string, unknown>> }>('network.interface', 'dump');
    const interfaces = dump.interface ?? [];
    const hasDefaultRoute = (i: Record<string, unknown>) =>
      ((i.route as Array<{ target?: string; mask?: number }> | undefined) ?? []).some((r) => r.target === '0.0.0.0' && r.mask === 0);
    const wan =
      interfaces.find((i) => i.interface === 'wan') ?? interfaces.find((i) => hasDefaultRoute(i) && i.interface !== 'loopback');
    if (!wan) return { connected: false };

    const address = ((wan['ipv4-address'] as Array<{ address?: string }> | undefined) ?? [])[0]?.address;
    const gateway = ((wan.route as Array<{ target?: string; mask?: number; nexthop?: string }> | undefined) ?? []).find(
      (r) => r.target === '0.0.0.0' && r.mask === 0,
    )?.nexthop;
    return {
      connected: wan.up === true && !!address,
      ip: address,
      gateway: gateway && gateway !== '0.0.0.0' ? gateway : undefined,
      type: typeof wan.proto === 'string' ? wan.proto : undefined,
    };
  }

  override async getDevices(): Promise<ConnectedDevice[]> {
    const [lan, wireless, leases] = await Promise.all([this.lanDevices(), this.wirelessMap(), this.leases()]);
    const devices = new Map<string, ConnectedDevice>();

    // Wi-Fi clients: authoritative for who is connected, and they carry packet counters.
    for (const ifname of await this.wifiDevices()) {
      const band = await this.bandOf(ifname);
      const guest = wireless.get(ifname)?.guest ?? false;
      const assoc = await this.optional(() => this.client.call<{ results?: Array<Record<string, unknown>> }>('iwinfo', 'assoclist', { device: ifname }));
      for (const station of assoc?.results ?? []) {
        const mac = parseMac(station.mac as string);
        if (!mac) continue;
        const rx = station.rx as { packets?: number; bytes?: number } | undefined;
        const tx = station.tx as { packets?: number; bytes?: number } | undefined;
        const bytes = rx?.bytes !== undefined || tx?.bytes !== undefined ? (rx?.bytes ?? 0) + (tx?.bytes ?? 0) : undefined;
        devices.set(mac, {
          mac,
          connection: connectionOf(band, guest),
          packetsReceived: toNumber(rx?.packets),
          packetsSent: toNumber(tx?.packets),
          totalBytes: bytes,
        });
      }
    }

    // Everything else on the LAN: the ARP table says who answered recently.
    const arp = await this.arp();
    for (const entry of arp) {
      if (lan.size && !lan.has(entry.device)) continue;
      if (!devices.has(entry.mac)) devices.set(entry.mac, { mac: entry.mac, ip: entry.ip, connection: 'wired' });
      else devices.get(entry.mac)!.ip ??= entry.ip;
    }
    // No ARP access: fall back to leases so the list is not empty.
    if (!arp.length) {
      for (const lease of leases.values()) if (!devices.has(lease.mac)) devices.set(lease.mac, { mac: lease.mac, connection: 'unknown' });
    }

    for (const device of devices.values()) {
      const lease = leases.get(device.mac);
      device.ip ??= lease?.ip;
      device.hostname = lease?.hostname || undefined;
    }
    return [...devices.values()];
  }

  override async getRadios(): Promise<WifiRadio[]> {
    const status = await this.optional(() => this.client.call<Record<string, WirelessRadio>>('network.wireless', 'status'));
    const radios: WifiRadio[] = [];
    for (const [radioName, radio] of Object.entries(status ?? {})) {
      for (const iface of radio.interfaces ?? []) {
        const cfg = iface.config ?? {};
        if (cfg.mode && cfg.mode !== 'ap') continue;
        const info = iface.ifname
          ? await this.optional(() => this.client.call<{ frequency?: number; channel?: number }>('iwinfo', 'info', { device: iface.ifname }))
          : undefined;
        const freq = toNumber(info?.frequency);
        const configured = radio.config?.channel;
        const channel = toNumber(info?.channel) ?? (freq ? channelFromFrequency(freq) : undefined) ?? toNumber(configured);
        const band: Band =
          (freq ? bandFromFrequency(freq) : undefined) ?? (radio.config?.band === '5g' || (channel !== undefined && channel > 14) ? '5GHz' : '2.4GHz');
        radios.push({
          id: iface.section ?? `${radioName}:${iface.ifname ?? radios.length}`,
          band,
          guest: this.isGuest(cfg.network),
          enabled: radio.up === true && !truthy(radio.disabled) && !truthy(cfg.disabled),
          ssid: cfg.ssid,
          channel,
          autoChannel: configured === 'auto' || configured === 0 || configured === '0',
          possibleChannels: iface.ifname ? await this.freqlist(iface.ifname) : undefined,
          bandwidth: radio.config?.htmode,
        });
      }
    }
    return radios;
  }

  override async reboot(): Promise<void> {
    try {
      await this.client.call('system', 'reboot');
    } catch (err) {
      // The router may drop the connection while it goes down.
      if (err instanceof UbusError) throw err;
    }
    await this.client.logout();
  }

  /** `raw("system board")` or `raw('iwinfo info {"device":"wlan0"}')`: any ubus call, for debugging new firmware. */
  async raw(name: string): Promise<unknown> {
    const match = /^(\S+)\s+(\S+)(?:\s+(.*))?$/.exec(name.trim());
    if (!match) throw new RouterError('Use: <object> <method> [json arguments], e.g. "system board"');
    const args = match[3] ? (JSON.parse(match[3]) as Record<string, unknown>) : {};
    return this.client.call(match[1]!, match[2]!, args);
  }

  // ---- helpers ------------------------------------------------------------

  /** Runs a call that may be unavailable (package not installed, ACL): undefined instead of an error. */
  private async optional<T>(fn: () => Promise<T>): Promise<T | undefined> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof UbusError && err.missing) return undefined;
      throw err;
    }
  }

  private async wifiDevices(): Promise<string[]> {
    const res = await this.optional(() => this.client.call<{ devices?: string[] }>('iwinfo', 'devices'));
    return res?.devices ?? [];
  }

  private async bandOf(ifname: string): Promise<Band> {
    const info = await this.optional(() => this.client.call<{ frequency?: number; channel?: number }>('iwinfo', 'info', { device: ifname }));
    const freq = toNumber(info?.frequency);
    return (freq ? bandFromFrequency(freq) : undefined) ?? ((toNumber(info?.channel) ?? 0) > 14 ? '5GHz' : '2.4GHz');
  }

  private async freqlist(ifname: string): Promise<number[] | undefined> {
    const res = await this.optional(() => this.client.call<{ results?: Array<{ channel?: number; restricted?: boolean }> }>('iwinfo', 'freqlist', { device: ifname }));
    const channels = (res?.results ?? []).filter((r) => !r.restricted && r.channel !== undefined).map((r) => r.channel!);
    return channels.length ? channels : undefined;
  }

  private isGuest(network: string[] | string | undefined): boolean {
    const names = Array.isArray(network) ? network : network ? [network] : [];
    return names.some((n) => /guest/i.test(n));
  }

  /** ifname -> whether it is a guest network. */
  private async wirelessMap(): Promise<Map<string, { guest: boolean }>> {
    const status = await this.optional(() => this.client.call<Record<string, WirelessRadio>>('network.wireless', 'status'));
    const map = new Map<string, { guest: boolean }>();
    for (const radio of Object.values(status ?? {})) {
      for (const iface of radio.interfaces ?? []) if (iface.ifname) map.set(iface.ifname, { guest: this.isGuest(iface.config?.network) });
    }
    return map;
  }

  /** L3 devices of the LAN side (br-lan...), so ARP entries from the WAN side are not shown as devices. */
  private async lanDevices(): Promise<Set<string>> {
    const dump = await this.optional(() => this.client.call<{ interface?: Array<Record<string, unknown>> }>('network.interface', 'dump'));
    const devices = new Set<string>();
    for (const i of dump?.interface ?? []) {
      if (i.up === true && i.proto === 'static' && i.interface !== 'loopback' && typeof i.l3_device === 'string') devices.add(i.l3_device);
    }
    return devices;
  }

  private async leases(): Promise<Map<string, { mac: string; ip?: string; hostname?: string }>> {
    const map = new Map<string, { mac: string; ip?: string; hostname?: string }>();
    const res = await this.optional(() =>
      this.client.call<{ dhcp_leases?: Array<{ macaddr?: string; ipaddr?: string; hostname?: string }> }>('luci-rpc', 'getDHCPLeases'),
    );
    for (const l of res?.dhcp_leases ?? []) {
      const mac = parseMac(l.macaddr);
      if (mac) map.set(mac, { mac, ip: l.ipaddr, hostname: l.hostname && l.hostname !== '*' ? l.hostname : undefined });
    }
    if (map.size) return map;

    // Without luci-rpc the lease file is the same data: "expiry mac ip hostname clientid".
    const file = await this.optional(() => this.client.call<{ data?: string }>('file', 'read', { path: '/tmp/dhcp.leases' }));
    for (const line of (file?.data ?? '').split('\n')) {
      const [, macRaw, ip, hostname] = line.trim().split(/\s+/);
      const mac = parseMac(macRaw);
      if (mac) map.set(mac, { mac, ip, hostname: hostname && hostname !== '*' ? hostname : undefined });
    }
    return map;
  }

  /** Complete ARP entries ("flags 0x2"): neighbours that answered. */
  private async arp(): Promise<Array<{ mac: string; ip: string; device: string }>> {
    const file = await this.optional(() => this.client.call<{ data?: string }>('file', 'read', { path: '/proc/net/arp' }));
    const entries: Array<{ mac: string; ip: string; device: string }> = [];
    for (const line of (file?.data ?? '').split('\n').slice(1)) {
      const [ip, , flags, macRaw, , device] = line.trim().split(/\s+/);
      const mac = parseMac(macRaw);
      if (!ip || !device || !mac || mac === '00:00:00:00:00:00') continue;
      if ((Number.parseInt(flags ?? '0', 16) & 0x2) === 0) continue;
      entries.push({ mac, ip, device });
    }
    return entries;
  }
}

function connectionOf(band: Band, guest: boolean): ConnectionType {
  if (guest) return band === '5GHz' ? 'guest-5' : 'guest-2.4';
  return band === '5GHz' ? 'wifi-5' : 'wifi-2.4';
}
