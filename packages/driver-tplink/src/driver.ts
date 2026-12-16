import {
  normalizeMac,
  type Band,
  type Capability,
  type ConnectedDevice,
  type ConnectionType,
  type RouterCredentials,
  type RouterDriver,
  type RouterInfo,
  type WanStatus,
  type WifiRadio,
} from '@routerpilot/core';
import { CgiGdprClient, isRouterRefusal, TpLinkError } from './client.js';
import type { RsaMode } from './crypto.js';
import { ActType, attr, attrName, type Act, type ActObject } from './protocol.js';

export interface TpLinkDriverOptions extends RouterCredentials {
  rsaMode: RsaMode;
  /**
   * TP-Link allows only one admin session at a time: while we are logged in,
   * the owner cannot open the router's own web page. So we log out after
   * this many ms without requests.
   */
  idleLogoutMs?: number;
  fetch?: typeof fetch;
}

/** X_TP_ConnType values in LAN_HOST_ENTRY. */
const CONN_TYPES: Record<string, ConnectionType> = {
  '0': 'wired',
  '1': 'wifi-2.4',
  '2': 'guest-2.4',
  '3': 'wifi-5',
  '4': 'guest-5',
};

const DEFAULT_STATS_INTERVAL_S = 10;
const GUEST_PREFIX = 'guest:';

/** "1,2,0,0,0,0" -> 2 (the WLAN index inside the stack). */
const wlanIndex = (stack: string) => stack.split(',')[1] ?? '';

function parseBand(value: string | undefined, fallbackIndex: string): Band {
  if (value && /5/.test(value)) return '5GHz';
  if (value && /2\.?4/.test(value)) return '2.4GHz';
  return fallbackIndex === '2' ? '5GHz' : '2.4GHz';
}

/** TR-098 PossibleChannels comes as "1-13", "1,2,3" or "36,40,44-48". */
export function parseChannelList(value: string | undefined): number[] | undefined {
  if (!value) return undefined;
  const out: number[] = [];
  for (const part of value.split(',')) {
    const range = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(part);
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      // 5 GHz ranges step by 4 (36-48 = 36,40,44,48); 2.4 GHz ranges step by 1.
      const step = from > 14 ? 4 : 1;
      for (let c = from; c <= to; c += step) out.push(c);
    } else if (/^\s*\d+\s*$/.test(part)) {
      out.push(Number(part));
    }
  }
  return out.length ? [...new Set(out)].sort((a, b) => a - b) : undefined;
}

const num = (v: string | undefined) => (v !== undefined && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : undefined);
const bool = (v: string | undefined) => v === '1' || v?.toLowerCase() === 'true';

/**
 * Driver for TP-Link routers with the encrypted "cgi_gdpr" web UI.
 * Tested: Archer C50 v4 (rsaMode "pkcs1"), TL-WR841N v14 (rsaMode "raw").
 */
export class TpLinkCgiGdprDriver implements RouterDriver {
  readonly capabilities: readonly Capability[] = [
    'info',
    'wan',
    'devices',
    'traffic',
    'radios',
    'set-channel',
    'toggle-radio',
    'reboot',
    'raw',
  ];

  private readonly client: CgiGdprClient;
  private readonly idleLogoutMs: number;
  private queue: Promise<unknown> = Promise.resolve();
  private idleTimer: NodeJS.Timeout | undefined;

  constructor(options: TpLinkDriverOptions) {
    this.client = new CgiGdprClient({
      host: options.host,
      username: options.username,
      password: options.password,
      rsaMode: options.rsaMode,
      fetch: options.fetch,
    });
    this.idleLogoutMs = options.idleLogoutMs ?? 20_000;
  }

  async connect(): Promise<void> {
    await this.run(async () => undefined);
  }

  async disconnect(): Promise<void> {
    clearTimeout(this.idleTimer);
    await this.serialize(async () => void (await this.client.logout()));
  }

  async getInfo(): Promise<RouterInfo> {
    const res = await this.run((c) =>
      c.act([{ type: ActType.GET, oid: 'IGD_DEV_INFO', attrs: ['modelName', 'hardwareVersion', 'softwareVersion'] }]),
    );
    const info = res.results.get(0)?.[0];
    return {
      vendor: 'TP-Link',
      model: attr(info, 'modelName') ?? 'TP-Link router',
      hardwareVersion: attr(info, 'hardwareVersion'),
      firmwareVersion: attr(info, 'softwareVersion'),
    };
  }

  async getWan(): Promise<WanStatus> {
    const fields = ['enable', 'connectionStatus', 'externalIPAddress', 'defaultGateway', 'name'];
    const candidates: ActObject[] = [];
    // PPPoE and IPoE/DHCP live in different objects; ask separately because a
    // firmware without one of them fails the whole batch.
    for (const oid of ['WAN_IP_CONN', 'WAN_PPP_CONN']) {
      try {
        const res = await this.run((c) => c.act([{ type: ActType.GS, oid, attrs: fields }]));
        candidates.push(...(res.results.get(0) ?? []).map((o) => ({ ...o, stack: `${oid}:${o.stack}` })));
      } catch (err) {
        if (!isRouterRefusal(err)) throw err;
      }
    }
    const enabled = candidates.filter((o) => bool(attr(o, 'enable')));
    const best =
      enabled.find((o) => attr(o, 'connectionStatus')?.toLowerCase() === 'connected') ?? enabled[0] ?? candidates[0];
    if (!best) return { connected: false };
    const ip = attr(best, 'externalIPAddress');
    return {
      connected: attr(best, 'connectionStatus')?.toLowerCase() === 'connected',
      ip: ip && ip !== '0.0.0.0' ? ip : undefined,
      gateway: attr(best, 'defaultGateway') || undefined,
      type: best.stack.startsWith('WAN_PPP_CONN') ? 'pppoe' : (attr(best, 'name') ?? 'ipoe'),
    };
  }

  async getDevices(): Promise<ConnectedDevice[]> {
    // Only the host list is required. Wi-Fi association and band objects differ
    // between firmwares (error 9003 = unknown object/attribute), and one unknown
    // object fails a whole batch, so each optional object is requested alone.
    const hosts = await this.run((c) =>
      c.act([
        { type: ActType.GL, oid: 'LAN_HOST_ENTRY', attrs: ['IPAddress', 'MACAddress', 'hostName', 'X_TP_ConnType'] },
      ]),
    );
    const optional = async (act: Act): Promise<ActObject[]> => {
      try {
        const res = await this.run((c) => c.act([act]));
        return res.results.get(0) ?? [];
      } catch (err) {
        if (!isRouterRefusal(err)) throw err;
        return [];
      }
    };
    const assocList = await optional({
      type: ActType.GS,
      oid: 'LAN_WLAN_ASSOC_DEV',
      attrs: ['associatedDeviceMACAddress', 'X_TP_TotalPacketsSent', 'X_TP_TotalPacketsReceived'],
    });
    // Band is a nice-to-have: retry without the attribute list if this firmware lacks X_TP_Band.
    let wlans = await optional({ type: ActType.GL, oid: 'LAN_WLAN', attrs: ['X_TP_Band'] });
    if (!wlans.length) wlans = await optional({ type: ActType.GL, oid: 'LAN_WLAN' });

    const bandByWlan = new Map<string, Band>();
    for (const w of wlans) bandByWlan.set(wlanIndex(w.stack), parseBand(attr(w, 'X_TP_Band'), wlanIndex(w.stack)));

    const devices = new Map<string, ConnectedDevice>();
    for (const host of hosts.results.get(0) ?? []) {
      const macRaw = attr(host, 'MACAddress');
      if (!macRaw || attr(host, 'active') === '0') continue;
      const mac = normalizeMac(macRaw);
      devices.set(mac, {
        mac,
        ip: attr(host, 'IPAddress') || undefined,
        hostname: attr(host, 'hostName') || undefined,
        connection: CONN_TYPES[attr(host, 'X_TP_ConnType') ?? ''] ?? 'unknown',
      });
    }

    for (const assoc of assocList) {
      const macRaw = attr(assoc, 'associatedDeviceMACAddress');
      if (!macRaw) continue;
      const mac = normalizeMac(macRaw);
      const band = bandByWlan.get(wlanIndex(assoc.stack)) ?? parseBand(undefined, wlanIndex(assoc.stack));
      const device = devices.get(mac) ?? { mac, connection: band === '5GHz' ? 'wifi-5' : 'wifi-2.4' };
      device.packetsSent = num(attr(assoc, 'X_TP_TotalPacketsSent'));
      device.packetsReceived = num(attr(assoc, 'X_TP_TotalPacketsReceived'));
      devices.set(mac, device);
    }

    // Traffic statistics are optional: older firmwares, or the "Traffic Statistics" page being off, fail here.
    // Real firmware reports one entry per host with totalBytes/currBytes (no upload/download split);
    // currBytes is what moved during the last statistics interval.
    try {
      const stats = await this.run((c) => c.act([{ type: ActType.GL, oid: 'STAT_ENTRY' }]));
      const byIp = new Map([...devices.values()].filter((d) => d.ip).map((d) => [d.ip!, d]));
      const interval = await this.statsInterval();
      for (const s of stats.results.get(0) ?? []) {
        const macRaw = attr(s, 'macAddress');
        const ip = attr(s, 'ipAddress');
        const device = macRaw ? devices.get(normalizeMac(macRaw)) : ip ? byIp.get(ip) : undefined;
        if (!device) continue;
        const curr = num(attr(s, 'currBytes'));
        if (curr !== undefined) device.rate = curr / interval;
        device.totalBytes = num(attr(s, 'totalBytes')) ?? device.totalBytes;
      }
    } catch (err) {
      if (!isRouterRefusal(err)) throw err;
    }

    return [...devices.values()];
  }

  /**
   * Length in seconds of the window "currBytes" covers (Traffic Statistics → time interval).
   * Not every firmware exposes it; TP-Link's default is 10 s.
   */
  private async statsInterval(): Promise<number> {
    try {
      const res = await this.run((c) => c.act([{ type: ActType.GL, oid: 'STAT_CFG' }]));
      for (const obj of res.results.get(0) ?? []) {
        for (const [name, value] of Object.entries(obj.attrs)) {
          const seconds = /interval/i.test(name) ? num(value) : undefined;
          if (seconds && seconds > 0) return seconds;
        }
      }
    } catch (err) {
      if (!isRouterRefusal(err)) throw err;
    }
    return DEFAULT_STATS_INTERVAL_S;
  }

  async getRadios(): Promise<WifiRadio[]> {
    // No attribute list = "give me everything": this way we discover the exact
    // names this firmware uses for channel settings instead of guessing.
    const res = await this.run((c) => c.act([{ type: ActType.GL, oid: 'LAN_WLAN' }]));
    const radios: WifiRadio[] = (res.results.get(0) ?? []).map((w) => this.toRadio(w));

    try {
      const guest = await this.run((c) => c.act([{ type: ActType.GL, oid: 'LAN_WLAN_GUESTNET', attrs: ['enable', 'name'] }]));
      for (const g of guest.results.get(0) ?? []) {
        const parent = radios.find((r) => wlanIndex(r.id) === wlanIndex(g.stack));
        const [a, b] = g.stack.split(',');
        radios.push({
          id: `${GUEST_PREFIX}${a},${b},1,0,0,0`,
          band: parent?.band ?? parseBand(undefined, wlanIndex(g.stack)),
          guest: true,
          enabled: bool(attr(g, 'enable')),
        });
      }
    } catch (err) {
      if (!isRouterRefusal(err)) throw err;
    }
    return radios;
  }

  async setChannel(radioId: string, channel: number | 'auto'): Promise<void> {
    if (radioId.startsWith(GUEST_PREFIX)) throw new Error('The guest network always uses the channel of its main network');

    await this.run(async (c) => {
      const res = await c.act([{ type: ActType.GET, oid: 'LAN_WLAN', stack: radioId }]);
      const current = res.results.get(0)?.[0];
      if (!current) throw new Error(`Wi-Fi radio ${radioId} not found`);

      const channelKey = attrName(current, 'channel');
      const autoKey = attrName(current, 'autoChannelEnable');
      if (!channelKey) {
        throw new Error(
          'This firmware does not expose a channel setting we recognise. Please open an issue with the output of `routerpilot raw LAN_WLAN`.',
        );
      }

      let attrs: string[];
      if (channel === 'auto') {
        attrs = autoKey ? [`${autoKey}=1`] : [`${channelKey}=0`];
      } else {
        const allowed = parseChannelList(attr(current, 'possibleChannels'));
        if (allowed && !allowed.includes(channel)) {
          throw new Error(`Channel ${channel} is not allowed by the router. Allowed: ${allowed.join(', ')}`);
        }
        attrs = autoKey ? [`${autoKey}=0`, `${channelKey}=${channel}`] : [`${channelKey}=${channel}`];
      }
      await c.act([{ type: ActType.SET, oid: 'LAN_WLAN', stack: radioId, attrs }]);
    });
  }

  async setRadioEnabled(radioId: string, enabled: boolean): Promise<void> {
    const act: Act = radioId.startsWith(GUEST_PREFIX)
      ? { type: ActType.SET, oid: 'LAN_WLAN_MSSIDENTRY', stack: radioId.slice(GUEST_PREFIX.length), attrs: [`enable=${enabled ? 1 : 0}`] }
      : { type: ActType.SET, oid: 'LAN_WLAN', stack: radioId, attrs: [`enable=${enabled ? 1 : 0}`] };
    await this.run((c) => c.act([act]));
  }

  async reboot(): Promise<void> {
    await this.run(async (c) => {
      try {
        await c.actRaw([{ type: ActType.OP, oid: 'ACT_REBOOT' }]);
      } finally {
        // The router goes down mid-answer; the session is gone either way.
        c.dropSession();
      }
    });
  }

  async raw(name: string): Promise<unknown> {
    if (!/^[A-Z0-9_]+$/.test(name)) throw new Error('Object name must look like LAN_WLAN');
    const res = await this.run((c) => c.actRaw([{ type: ActType.GL, oid: name }]));
    return { error: res.error, objects: [...res.results.values()].flat() };
  }

  private toRadio(w: ActObject): WifiRadio {
    const index = wlanIndex(w.stack);
    const autoChannel = attr(w, 'autoChannelEnable');
    const channel = num(attr(w, 'X_TP_CurrentChannel', 'currentChannel', 'channel'));
    return {
      id: w.stack,
      band: parseBand(attr(w, 'X_TP_Band', 'operatingFrequencyBand'), index),
      guest: false,
      enabled: bool(attr(w, 'enable')),
      ssid: attr(w, 'SSID'),
      channel: channel || undefined,
      autoChannel: autoChannel !== undefined ? bool(autoChannel) : channel === 0 ? true : undefined,
      possibleChannels: parseChannelList(attr(w, 'possibleChannels')),
      bandwidth: attr(w, 'X_TP_Bandwidth', 'operatingChannelBandwidth'),
    };
  }

  /** Runs one operation: requests are serialized, we log in on demand and log out when idle. */
  private run<T>(fn: (client: CgiGdprClient) => Promise<T>): Promise<T> {
    return this.serialize(async () => {
      clearTimeout(this.idleTimer);
      try {
        if (!this.client.loggedIn) await this.client.login();
        try {
          return await fn(this.client);
        } catch (err) {
          // One retry with a fresh login if the router silently dropped our session.
          if (err instanceof TpLinkError && !this.client.loggedIn && err.message === 'Session expired') {
            await this.client.login();
            return await fn(this.client);
          }
          throw err;
        }
      } finally {
        this.idleTimer = setTimeout(() => void this.serialize(async () => void (await this.client.logout())), this.idleLogoutMs);
        this.idleTimer.unref?.();
      }
    });
  }

  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
