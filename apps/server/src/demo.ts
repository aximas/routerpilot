import type { ConnectedDevice, ScannedNetwork } from '@routerpilot/core';
import type { EmulatorHost } from '@routerpilot/driver-tplink';
import type { WifiScanResult } from '@routerpilot/scanner';
import type { HistoryStore } from './history.js';
import type { RouterService } from './service.js';
import { asus, AsusDriver, createFakeAsus } from '@routerpilot/driver-asus';
import { createFakeKeenetic, KeeneticDriver, keenetic } from '@routerpilot/driver-keenetic';
import { createFakeMikroTik, MikroTikDriver, mikrotik } from '@routerpilot/driver-mikrotik';
import { createFakeOpenWrt, OpenWrtDriver, openwrt } from '@routerpilot/driver-openwrt';
import type { DriverDescriptor, RouterDriver } from '@routerpilot/core';

/**
 * A typical apartment block: 2.4 GHz is crowded around channel 6 (where most
 * routers sit out of the box), 5 GHz is mostly free.
 */
const NEIGHBOURS: Array<[string, number, number]> = [
  ['TP-Link_8A2C', 6, -38], // our own router, the analyzer must ignore it
  ['TP-Link_8A2C_5G', 36, -45],
  ['Uztelecom_5F21', 6, -52],
  ['TP-Link_1E44', 6, -61],
  ['Keenetic-3310', 7, -66],
  ['Redmi Note 12', 4, -70],
  ['ZTE_F670L_B2E1', 1, -74],
  ['Beeline_Home', 1, -81],
  ['MikroTik-2F11A0', 11, -84],
  ['HUAWEI-B311-9A1C', 9, -77],
  ['Xiaomi_77A0_5G', 36, -63],
  ['Tenda_5G_9F', 44, -79],
  ['DIRECT-5B-HP M28', 6, -73],
];

export function demoWifiScan(): Promise<WifiScanResult> {
  const networks: ScannedNetwork[] = NEIGHBOURS.map(([ssid, channel, dbm], i) => ({
    ssid,
    bssid: `02:00:00:00:00:${i.toString(16).padStart(2, '0')}`,
    channel,
    band: channel <= 14 ? '2.4GHz' : '5GHz',
    // A little jitter so repeated scans look alive.
    signalDbm: dbm + Math.round(Math.random() * 4 - 2),
  }));
  return Promise.resolve({ platform: 'demo' as NodeJS.Platform, networks });
}

// ---- other brands -----------------------------------------------------------

export const DEMO_ROUTERS = ['tplink', 'asus', 'keenetic', 'mikrotik', 'openwrt'] as const;
export type DemoRouter = (typeof DEMO_ROUTERS)[number];

/** A driver wired to its in-process fake router (no sockets), to see how another brand looks in the panel. */
export function fakeBrand(name: Exclude<DemoRouter, 'tplink'>): { descriptor: DriverDescriptor; host: string; driver: ReturnType<DriverDescriptor['create']> } {
  const login = (host: string) => ({ host, username: 'admin', password: 'secret' });
  switch (name) {
    case 'asus':
      return { descriptor: asus, host: 'http://192.168.50.1', driver: new AsusDriver({ ...login('http://192.168.50.1'), fetch: createFakeAsus({ password: 'secret' }).fetch }) };
    case 'keenetic':
      return { descriptor: keenetic, host: 'http://192.168.1.1', driver: new KeeneticDriver({ ...login('http://192.168.1.1'), fetch: createFakeKeenetic({ password: 'secret' }).fetch }) };
    case 'mikrotik':
      return { descriptor: mikrotik, host: 'http://192.168.88.1', driver: new MikroTikDriver({ ...login('http://192.168.88.1'), fetch: createFakeMikroTik({ password: 'secret' }).fetch }) };
    case 'openwrt':
      return { descriptor: openwrt, host: 'http://192.168.1.1', driver: new OpenWrtDriver({ ...login('http://192.168.1.1'), fetch: createFakeOpenWrt({ password: 'secret' }).fetch }) };
  }
}

// ---- demo home --------------------------------------------------------------

/** How likely a device is online at a given local hour and weekday (0 = Sunday), 0..1. */
type Presence = (hour: number, weekday: number) => number;

const always: Presence = () => 0.99;
const daytime: Presence = (h) => (h >= 8 && h < 23 ? 0.9 : 0.05);
const evenings: Presence = (h) => (h >= 18 || h < 1 ? 0.85 : 0.04);
const awake: Presence = (h) => (h >= 7 || h < 1 ? 0.8 : 0.1);
const weekendEvenings: Presence = (h, d) => ((d === 0 || d === 6) && h >= 12 && h < 22 ? 0.7 : 0.03);

export interface DemoDevice {
  mac: string;
  ip: string;
  /** What the router calls it (DHCP host name). Empty: the router does not know. */
  hostName: string;
  /** 0 cable, 1 Wi-Fi 2.4 GHz, 3 Wi-Fi 5 GHz. */
  connType: 0 | 1 | 3;
  /** Router counters, bytes, at the moment the demo starts. */
  rx: number;
  tx: number;
  presence: Presence;
  /** Typical bytes per 5-minute step while online. */
  perStep: number;
  /** What the owner did in the panel: a name, an icon, a group. Left out: the device shows up as "new". */
  label?: { name: string; icon: string; group: string };
}

/**
 * A family flat: laptops and phones, a TV, a speaker, a console, a printer, a camera, a vacuum, a warm floor,
 * a guest phone, and two devices nobody has named yet (they show up as "new"). Addresses are made up.
 */
export const DEMO_DEVICES: DemoDevice[] = [
  { mac: 'f0:18:98:4a:11:02', ip: '192.168.0.100', hostName: 'MacBook-Pro', connType: 3, rx: 8_200_000_000, tx: 610_000_000, presence: daytime, perStep: 5_200_000, label: { name: 'Work laptop', icon: 'laptop', group: 'Family' } },
  { mac: '8c:85:90:3b:7e:19', ip: '192.168.0.101', hostName: 'iPhone', connType: 3, rx: 2_100_000_000, tx: 300_000_000, presence: awake, perStep: 1_400_000, label: { name: "Anna's iPhone", icon: 'phone', group: 'Family' } },
  { mac: '50:8f:4c:21:9a:c4', ip: '192.168.0.102', hostName: 'Redmi-Note-12', connType: 1, rx: 950_000_000, tx: 120_000_000, presence: evenings, perStep: 900_000, label: { name: "Max's phone", icon: 'phone', group: 'Family' } },
  { mac: '00:e0:4c:68:01:33', ip: '192.168.0.103', hostName: 'DESKTOP-HOME', connType: 0, rx: 15_400_000_000, tx: 1_200_000_000, presence: (h) => (h >= 10 && h < 24 ? 0.9 : 0.05), perStep: 11_000_000, label: { name: 'Home PC', icon: 'desktop', group: 'Family' } },
  { mac: 'a4:c1:38:5d:22:e7', ip: '192.168.0.104', hostName: '', connType: 1, rx: 12_000_000, tx: 4_000_000, presence: always, perStep: 5_000 },
  { mac: '9c:8e:cd:0f:4b:a1', ip: '192.168.0.105', hostName: 'android-tv', connType: 1, rx: 22_000_000_000, tx: 400_000_000, presence: (h) => (h >= 19 && h < 24 ? 0.9 : 0.02), perStep: 16_000_000, label: { name: 'Living room TV', icon: 'tv', group: 'Home' } },
  { mac: '3c:0b:4f:7a:12:90', ip: '192.168.0.106', hostName: 'yandex-station', connType: 1, rx: 1_800_000_000, tx: 260_000_000, presence: awake, perStep: 700_000, label: { name: 'Kitchen speaker', icon: 'speaker', group: 'Home' } },
  { mac: 'f8:46:1c:2d:90:3e', ip: '192.168.0.107', hostName: 'PS5-0231', connType: 0, rx: 62_000_000_000, tx: 2_900_000_000, presence: weekendEvenings, perStep: 90_000_000, label: { name: 'PlayStation', icon: 'console', group: 'Home' } },
  { mac: '3c:d9:2b:5e:41:08', ip: '192.168.0.108', hostName: 'HP-LaserJet-M28', connType: 1, rx: 40_000_000, tx: 18_000_000, presence: always, perStep: 14_000, label: { name: 'Printer', icon: 'printer', group: 'Home' } },
  { mac: '78:11:dc:a3:60:5b', ip: '192.168.0.109', hostName: 'roborock-vacuum', connType: 1, rx: 520_000_000, tx: 90_000_000, presence: (h) => (h >= 10 && h < 12 ? 0.95 : 0.35), perStep: 240_000, label: { name: 'Robot vacuum', icon: 'vacuum', group: 'Home' } },
  { mac: 'c0:56:e3:19:ab:77', ip: '192.168.0.110', hostName: 'ipcam-hall', connType: 1, rx: 4_100_000_000, tx: 48_000_000_000, presence: always, perStep: 14_000_000, label: { name: 'Hallway camera', icon: 'camera', group: 'Home' } },
  { mac: '24:6f:28:c2:0d:41', ip: '192.168.0.111', hostName: 'esp-warm-floor', connType: 1, rx: 36_000_000, tx: 22_000_000, presence: always, perStep: 18_000, label: { name: 'Warm floor', icon: 'climate', group: 'Home' } },
  { mac: '8c:79:f5:30:ee:19', ip: '192.168.0.112', hostName: 'Galaxy-S23', connType: 3, rx: 680_000_000, tx: 70_000_000, presence: weekendEvenings, perStep: 2_000_000, label: { name: 'Guest phone', icon: 'phone', group: 'Guests' } },
  { mac: '7a:3c:91:0e:55:d2', ip: '192.168.0.113', hostName: '', connType: 3, rx: 210_000_000, tx: 33_000_000, presence: evenings, perStep: 250_000 },
];

const BYTES_PER_PACKET_RX = 1200;
const BYTES_PER_PACKET_TX = 900;
const connectionOf = (t: 0 | 1 | 3) => (t === 0 ? 'wired' : t === 1 ? 'wifi-2.4' : 'wifi-5');

/** The devices as the emulated TP-Link router reports them. */
export function demoHosts(): EmulatorHost[] {
  return DEMO_DEVICES.map((d) => ({ mac: d.mac.toUpperCase(), ip: d.ip, hostName: d.hostName, connType: d.connType, totalRx: d.rx, totalTx: d.tx }));
}

/** What the owner would have done in the panel already: names, icons, groups. Two devices stay unnamed on purpose. */
export async function labelDemoDevices(service: Pick<RouterService, 'updateDevice'>): Promise<void> {
  for (const d of DEMO_DEVICES) {
    if (d.label) await service.updateDevice(d.mac, { name: d.label.name, icon: d.label.icon, group: d.label.group, trusted: true });
  }
}

// ---- demo history -----------------------------------------------------------

/** Small deterministic generator: the demo history looks the same on every start. */
function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One device for the history generator: who it is, when it is around, and where its counters must end. */
export interface SeedDevice {
  mac: string;
  connection: string;
  ip?: string;
  hostname?: string;
  presence: Presence;
  perStep: number;
  endBytes: number;
  endPackets: number;
}

export function demoSeedDevices(): SeedDevice[] {
  return DEMO_DEVICES.map((d) => ({
    mac: d.mac,
    connection: connectionOf(d.connType),
    ip: d.ip,
    hostname: d.hostName || undefined,
    presence: d.presence,
    perStep: d.perStep,
    endBytes: d.rx + d.tx,
    endPackets: Math.round(d.rx / BYTES_PER_PACKET_RX + d.tx / BYTES_PER_PACKET_TX),
  }));
}

/** For any other emulated router: history for whatever devices it reports now, with believable habits. */
export function seedDevicesFrom(devices: ConnectedDevice[]): SeedDevice[] {
  const habits: Array<[Presence, number]> = [[daytime, 3_000_000], [awake, 1_000_000], [evenings, 6_000_000], [always, 60_000]];
  return devices.map((d, i) => {
    const [presence, perStep] = habits[i % habits.length]!;
    return {
      mac: d.mac,
      connection: d.connection,
      ip: d.ip,
      hostname: d.hostname,
      presence,
      perStep,
      endBytes: d.totalBytes ?? 0,
      endPackets: (d.packetsSent ?? 0) + (d.packetsReceived ?? 0),
    };
  });
}

/**
 * Days of plausible life for the devices, plus two internet outages, so History and Monitoring are not empty
 * in the demo. Counters are generated backwards from where the emulated router's own counters are now,
 * otherwise the first live snapshot would look like a giant burst of traffic.
 */
export function seedDemoHistory(store: HistoryStore, now = Date.now(), days = 7, stepMs = 5 * 60_000, devices: SeedDevice[] = demoSeedDevices()): void {
  const rand = rng(42);
  const start = now - days * 24 * 3600_000;
  // A short outage a couple of hours ago, a longer one in the night two days ago.
  const outages: Array<[number, number]> = [
    [now - 2 * 3600_000, now - 2 * 3600_000 + 12 * 60_000],
    [now - 50 * 3600_000, now - 50 * 3600_000 + 40 * 60_000],
  ];

  // Generate first, write later (the counters need the totals).
  const steps: Array<{ ts: number; present: Array<{ i: number; bytes: number }> }> = [];
  const added = devices.map(() => 0);
  for (let ts = start; ts <= now; ts += stepMs) {
    const date = new Date(ts);
    const present: Array<{ i: number; bytes: number }> = [];
    devices.forEach((d, i) => {
      if (rand() >= d.presence(date.getHours(), date.getDay())) return;
      const bytes = Math.floor(d.perStep * (0.2 + rand() * 1.6));
      added[i]! += bytes;
      present.push({ i, bytes });
    });
    steps.push({ ts, present });
  }
  const byteCounters = devices.map((d, i) => Math.max(0, d.endBytes - added[i]!));
  const packetCounters = devices.map((d, i) => Math.max(0, d.endPackets - Math.round(added[i]! / 1100)));

  for (const { ts, present: here } of steps) {
    store.recordSnapshot(
      ts,
      here.map(({ i, bytes }) => {
        const d = devices[i]!;
        byteCounters[i]! += bytes;
        packetCounters[i]! += Math.round(bytes / 1100);
        return { mac: d.mac, connection: d.connection, ip: d.ip, packets: packetCounters[i]!, bytes: byteCounters[i]!, hostname: d.hostname };
      }),
    );

    const down = outages.some(([from, to]) => ts >= from && ts < to);
    store.recordNet(
      ts,
      ['1.1.1.1', '8.8.8.8', '9.9.9.9'].map((target) =>
        down ? { target, ok: false } : { target, ok: true, ms: Math.round(14 + rand() * 12 + (rand() > 0.97 ? 80 : 0)) },
      ),
    );
    store.recordWan(ts, !down, down ? undefined : '10.20.30.40');
  }
}
