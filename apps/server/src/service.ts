import {
  analyzeChannels,
  normalizeMac,
  NotSupportedError,
  type Band,
  type Capability,
  type ChannelReport,
  type ConnectionType,
  type DriverDescriptor,
  type RouterDriver,
  type RouterInfo,
  type ScannedNetwork,
  type WanStatus,
  type WifiRadio,
} from '@routerpilot/core';
import type { LanNeighbour, WifiScanResult } from '@routerpilot/scanner';
import type { Collected } from './collector.js';
import type { ConfigStore } from './config.js';
import { Redactor } from './redact.js';
import { buildReport } from './report.js';
import { bucketFor, type HistoryStore, type MonitoringReport, type SeriesPoint } from './history.js';
import { guessIcon, isDeviceIcon } from './icons.js';
import { isRandomizedMac, lookupVendor } from './vendor.js';

export type Mode = 'none' | 'router' | 'demo';

export interface DeviceView {
  mac: string;
  ip?: string;
  hostname?: string;
  name?: string;
  vendor?: string;
  /** Icon id: the owner's choice, else a guess from hostname and vendor. */
  icon: string;
  iconGuessed: boolean;
  group?: string;
  randomizedMac: boolean;
  connection: ConnectionType;
  downRate?: number;
  upRate?: number;
  /** Combined current rate, bytes/s, for routers that do not split download and upload. */
  rate?: number;
  totalBytes?: number;
  firstSeen: string;
  trusted: boolean;
  source: 'router' | 'lan';
}

export interface RadioAnalysis {
  radio?: WifiRadio;
  band: Band;
  report: ChannelReport;
}

export interface WifiAnalysis {
  platform: string;
  error?: string;
  scannedAt: string;
  networks: ScannedNetwork[];
  analyses: RadioAnalysis[];
}

export interface ServiceDeps {
  drivers: DriverDescriptor[];
  config: ConfigStore;
  scanWifi: () => Promise<WifiScanResult>;
  discoverLan: () => Promise<LanNeighbour[]>;
  history?: HistoryStore;
}

export class ValidationError extends Error {}

/** "192.168.100.1/", " tplinkwifi.net " or "https://10.0.0.1:8443/index.html" -> scheme://host[:port]. */
export function normalizeHost(raw: string): string {
  const text = raw.trim();
  const withScheme = /^https?:\/\//i.test(text) ? text : `http://${text}`;
  try {
    const url = new URL(withScheme);
    if (!url.hostname) throw new Error('empty host');
    return url.origin;
  } catch {
    throw new ValidationError(`"${raw}" is not a valid router address`);
  }
}

export class RouterService {
  mode: Mode = 'none';
  private driver: RouterDriver | undefined;
  private descriptor: DriverDescriptor | undefined;
  private host: string | undefined;
  private cachedScan: { at: number; result: WifiScanResult } | undefined;
  /** Called with every fresh answer from the router so history can store it for free. */
  onCollected?: (data: Collected) => void;

  constructor(private readonly deps: ServiceDeps) {}

  /** Restores a saved router connection (without contacting the router yet). */
  async init(): Promise<void> {
    const saved = this.deps.config.get().router;
    if (!saved?.password) return;
    const descriptor = this.deps.drivers.find((d) => d.id === saved.driverId);
    if (!descriptor) return;
    this.attach(descriptor, saved.host, descriptor.create({ host: saved.host, username: saved.username, password: saved.password }), 'router');
  }

  attach(descriptor: DriverDescriptor, host: string, driver: RouterDriver, mode: Mode): void {
    this.descriptor = descriptor;
    this.driver = driver;
    this.host = host;
    this.mode = mode;
  }

  status() {
    const saved = this.deps.config.get().router;
    return {
      mode: this.mode,
      driver: this.descriptor ? { id: this.descriptor.id, name: this.descriptor.name } : undefined,
      host: this.host,
      capabilities: this.driver?.capabilities ?? [],
      savedRouter: saved ? { driverId: saved.driverId, host: saved.host, username: saved.username, hasPassword: !!saved.password } : undefined,
    };
  }

  drivers() {
    return this.deps.drivers.map(({ id, name, vendor, maturity, testedModels, defaultHost, defaultUsername }) => ({
      id,
      name,
      vendor,
      maturity: maturity ?? 'tested',
      testedModels,
      defaultHost,
      defaultUsername,
    }));
  }

  async connect(input: { driverId: string; host: string; username?: string; password: string; remember: boolean }): Promise<RouterInfo> {
    const descriptor = this.deps.drivers.find((d) => d.id === input.driverId);
    if (!descriptor) throw new ValidationError(`Unknown driver ${input.driverId}`);
    if (!input.host || !input.password) throw new ValidationError('Router address and password are required');

    const host = normalizeHost(input.host);
    const driver = descriptor.create({ host, username: input.username, password: input.password });
    const info = await driver.getInfo(); // throws AuthError / network errors before we save anything

    await this.driver?.disconnect().catch(() => undefined);
    this.attach(descriptor, host, driver, this.mode === 'demo' ? 'demo' : 'router');
    if (this.mode === 'router') {
      await this.deps.config.update((c) => {
        c.router = { driverId: descriptor.id, host, username: input.username, password: input.remember ? input.password : undefined };
      });
    }
    return info;
  }

  async disconnect(forget: boolean): Promise<void> {
    await this.driver?.disconnect().catch(() => undefined);
    this.driver = undefined;
    this.descriptor = undefined;
    this.host = undefined;
    this.mode = 'none';
    // Forgetting drops the password only: the address and login stay, so signing in again is one field.
    if (forget) await this.deps.config.update((c) => { if (c.router) c.router = { ...c.router, password: undefined }; });
  }

  async overview(): Promise<{ info?: RouterInfo; wan?: WanStatus }> {
    const driver = this.require('info');
    const info = await driver.getInfo();
    const wan = driver.capabilities.includes('wan') ? await driver.getWan() : undefined;
    if (wan) this.onCollected?.({ wan });
    return { info, wan };
  }

  /** Fresh router state for the background recorder. Undefined when no router is connected. */
  async snapshot(): Promise<Collected | undefined> {
    const driver = this.driver;
    if (!driver || this.mode === 'none') return undefined;
    const devices = driver.capabilities.includes('devices') ? await driver.getDevices() : undefined;
    const wan = driver.capabilities.includes('wan') ? await driver.getWan() : undefined;
    return { devices, wan };
  }

  // ---- history & monitoring -------------------------------------------------

  async historyOverview(hours: number) {
    const store = this.deps.history;
    if (!store) return { enabled: false as const };
    const now = Date.now();
    const bucketMs = bucketFor(hours);
    const since = now - hours * 3600_000;
    const known = this.deps.config.get().knownDevices;
    // Names and icons come from the config; the hostname is the latest one stored with the samples.
    const devices = store.timelines(since, bucketMs, now).map((t) => {
      const entry = known[t.mac];
      const vendor = lookupVendor(t.mac);
      return {
        mac: t.mac,
        name: entry?.name,
        hostname: t.hostname,
        vendor,
        icon: entry?.icon && isDeviceIcon(entry.icon) ? entry.icon : guessIcon(entry?.name ?? t.hostname, vendor),
        group: entry?.group,
        cells: t.cells,
        onlinePct: t.knownCells ? Math.round((t.onlineCells / t.knownCells) * 100) : 0,
        lastSeen: t.lastSeen,
      };
    });
    devices.sort((a, b) => b.lastSeen - a.lastSeen);
    const hosts = new Map(devices.map((d) => [d.mac, d.hostname]));
    const events = store.recentEvents(40).map((e) => ({ ...e, name: known[e.mac]?.name ?? hosts.get(e.mac), vendor: lookupVendor(e.mac) }));
    return { enabled: true as const, since, bucketMs, devices, events };
  }

  async deviceHistory(macRaw: string, hours: number): Promise<{ enabled: boolean; mac: string; points: SeriesPoint[]; bucketMs: number }> {
    const mac = normalizeMac(macRaw);
    if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac)) throw new ValidationError('Bad MAC address');
    const store = this.deps.history;
    const bucketMs = bucketFor(hours);
    if (!store) return { enabled: false, mac, points: [], bucketMs };
    const now = Date.now();
    return { enabled: true, mac, bucketMs, points: store.series(mac, now - hours * 3600_000, bucketMs, now) };
  }

  async monitoring(hours: number): Promise<{ enabled: boolean } & Partial<MonitoringReport>> {
    const store = this.deps.history;
    if (!store) return { enabled: false };
    const now = Date.now();
    return { enabled: true, ...store.monitoring(now - hours * 3600_000, bucketFor(hours, 60_000), now) };
  }

  async devices(): Promise<DeviceView[]> {
    const now = new Date().toISOString();
    let raw: Array<Omit<DeviceView, 'vendor' | 'randomizedMac' | 'firstSeen' | 'trusted' | 'name' | 'icon' | 'iconGuessed' | 'group'>>;

    if (this.driver?.capabilities.includes('devices')) {
      const fromRouter = await this.driver.getDevices();
      this.onCollected?.({ devices: fromRouter });
      raw = fromRouter.map((d) => ({ ...d, source: 'router' as const }));
    } else {
      raw = (await this.deps.discoverLan()).map((n) => ({
        mac: normalizeMac(n.mac),
        ip: n.ip,
        hostname: n.hostname,
        connection: 'unknown' as const,
        source: 'lan' as const,
      }));
    }

    const known = this.deps.config.get().knownDevices;
    // The very first time we see the network, everything already there is the owner's baseline.
    const firstRun = Object.keys(known).length === 0;
    await this.deps.config.update((c) => {
      for (const d of raw) {
        const entry = c.knownDevices[d.mac];
        if (entry) entry.lastSeen = now;
        else c.knownDevices[d.mac] = { firstSeen: now, lastSeen: now, trusted: firstRun };
      }
    });

    return raw
      .map((d) => {
        const entry = known[d.mac]!;
        const vendor = lookupVendor(d.mac);
        const chosen = entry.icon && isDeviceIcon(entry.icon) ? entry.icon : undefined;
        return {
          ...d,
          name: entry.name,
          icon: chosen ?? guessIcon(entry.name ?? d.hostname, vendor),
          iconGuessed: !chosen,
          group: entry.group,
          vendor,
          randomizedMac: isRandomizedMac(d.mac),
          firstSeen: entry.firstSeen,
          trusted: entry.trusted,
        };
      })
      .sort((a, b) => Number(a.trusted) - Number(b.trusted) || ipOrder(a.ip) - ipOrder(b.ip));
  }

  async updateDevice(macRaw: string, patch: { name?: string; trusted?: boolean; icon?: string | null; group?: string | null }): Promise<void> {
    const mac = normalizeMac(macRaw);
    if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac)) throw new ValidationError('Bad MAC address');
    if (typeof patch.icon === 'string' && !isDeviceIcon(patch.icon)) throw new ValidationError('Unknown icon');
    await this.deps.config.update((c) => {
      const now = new Date().toISOString();
      const entry = (c.knownDevices[mac] ??= { firstSeen: now, lastSeen: now, trusted: false });
      if (patch.name !== undefined) entry.name = patch.name.trim().slice(0, 60) || undefined;
      if (patch.trusted !== undefined) entry.trusted = patch.trusted;
      // null = go back to the automatic icon / no group.
      if (patch.icon !== undefined) entry.icon = patch.icon ?? undefined;
      if (patch.group !== undefined) entry.group = patch.group?.trim().slice(0, 40) || undefined;
    });
  }

  async trustAll(): Promise<void> {
    await this.deps.config.update((c) => {
      for (const d of Object.values(c.knownDevices)) d.trusted = true;
    });
  }

  async radios(): Promise<WifiRadio[]> {
    return this.require('radios').getRadios();
  }

  async setChannel(radioId: string, channel: number | 'auto'): Promise<void> {
    if (channel !== 'auto' && (!Number.isInteger(channel) || channel < 1 || channel > 196)) {
      throw new ValidationError('Channel must be a number or "auto"');
    }
    await this.require('set-channel').setChannel(radioId, channel);
  }

  async setRadioEnabled(radioId: string, enabled: boolean): Promise<void> {
    await this.require('toggle-radio').setRadioEnabled(radioId, enabled);
  }

  async reboot(): Promise<void> {
    await this.require('reboot').reboot();
  }

  async raw(name: string): Promise<unknown> {
    const driver = this.require('raw');
    if (!driver.raw) throw new NotSupportedError('raw');
    return driver.raw(name);
  }

  /** The same answer as `raw`, with names, addresses, keys and the router's own address replaced (for the HTTP API). */
  async rawRedacted(name: string): Promise<unknown> {
    const saved = this.deps.config.get().router;
    const redactor = new Redactor({ secrets: [(this.host ?? '').replace(/^https?:\/\//, ''), saved?.username ?? ''] });
    return redactor.value(await this.raw(name));
  }

  async wifiAnalysis(force = false): Promise<WifiAnalysis> {
    if (force || !this.cachedScan || Date.now() - this.cachedScan.at > 20_000) {
      this.cachedScan = { at: Date.now(), result: await this.deps.scanWifi() };
    }
    const { result, at } = this.cachedScan;

    let radios: WifiRadio[] = [];
    if (this.driver?.capabilities.includes('radios')) {
      radios = (await this.driver.getRadios()).filter((r) => !r.guest);
    }
    const ownSsids = radios.map((r) => r.ssid).filter((s): s is string => !!s);

    const analyses: RadioAnalysis[] = [];
    const bands: Band[] = ['2.4GHz', '5GHz'];
    for (const band of bands) {
      const bandRadios = radios.filter((r) => r.band === band);
      const seen = result.networks.some((n) => n.band === band);
      if (!bandRadios.length && !seen) continue;
      for (const radio of bandRadios.length ? bandRadios : [undefined]) {
        analyses.push({
          radio,
          band,
          report: analyzeChannels(result.networks, {
            band,
            allowedChannels: radio?.possibleChannels,
            current: radio?.channel,
            ignoreSsids: ownSsids,
          }),
        });
      }
    }

    return {
      platform: result.platform,
      error: result.error,
      scannedAt: new Date(at).toISOString(),
      networks: result.networks.filter((n) => !ownSsids.includes(n.ssid)),
      analyses,
    };
  }

  /** Logs out of the router now but stays configured: the next request logs in again. */
  /** A compatibility report for the connected router (see report.ts). The router is read several times: one login at a time. */
  async compatibilityReport(): Promise<string> {
    if (!this.driver || !this.descriptor) throw new NotConnectedError();
    const saved = this.deps.config.get().router;
    return buildReport({ descriptor: this.descriptor, driver: this.driver, host: this.host ?? '', username: saved?.username });
  }

  async releaseSessions(): Promise<void> {
    await this.driver?.disconnect();
  }

  /** Never waits longer than `timeoutMs`: a hung router must not keep the process alive. */
  async shutdown(timeoutMs = 5000): Promise<void> {
    const logout = this.driver?.disconnect().catch((err: unknown) => {
      console.warn(`[router] could not log out: ${err instanceof Error ? err.message : String(err)}`);
    });
    if (!logout) return;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        console.warn(`[router] logout did not finish in ${timeoutMs} ms; the router will expire the session itself`);
        resolve();
      }, timeoutMs);
    });
    await Promise.race([logout, timeout]);
    clearTimeout(timer);
  }

  private require(capability: Capability): RouterDriver {
    if (!this.driver) throw new NotConnectedError();
    if (!this.driver.capabilities.includes(capability)) throw new NotSupportedError(capability);
    return this.driver;
  }
}

export class NotConnectedError extends Error {
  constructor() {
    super('No router connected');
    this.name = 'NotConnectedError';
  }
}

function ipOrder(ip: string | undefined): number {
  if (!ip) return Number.MAX_SAFE_INTEGER;
  return ip.split('.').reduce((acc, p) => acc * 256 + Number(p), 0);
}
