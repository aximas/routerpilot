import type { ScannedNetwork } from '@routerpilot/core';
import type { WifiScanResult } from '@routerpilot/scanner';
import type { HistoryStore } from './history.js';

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

/**
 * Three days of plausible life for the emulated router's devices, plus an
 * internet outage, so the History and Monitoring pages are not empty in the demo.
 */
const BYTES_PER_PACKET = 1100;

export function seedDemoHistory(store: HistoryStore, now = Date.now(), days = 3, stepMs = 5 * 60_000): void {
  const rand = rng(42);
  // [mac, connection, online hours (local), chance to be there inside those hours, packets per step]
  const devices: Array<[string, string, (h: number) => number, number, string?]> = [
    ['f0:18:98:4a:11:02', 'wifi-5', (h) => (h >= 9 && h < 23 ? 0.95 : 0.02), 3000, 'MacBook-Pro'],
    ['8c:85:90:3b:7e:19', 'wifi-5', (h) => (h >= 7 || h < 1 ? 0.8 : 0.1), 800, 'iPhone'],
    ['50:8f:4c:21:9a:c4', 'wifi-2.4', (h) => (h >= 18 || h < 8 ? 0.7 : 0.3), 500, 'Redmi-Note-12'],
    ['00:e0:4c:68:01:33', 'wired', (h) => (h >= 10 && h < 24 ? 0.9 : 0.05), 6000, 'DESKTOP-HOME'],
    ['a4:c1:38:5d:22:e7', 'wifi-2.4', () => 0.99, 40],
    ['9c:8e:cd:0f:4b:a1', 'wifi-2.4', (h) => (h >= 19 && h < 24 ? 0.9 : 0.02), 9000, 'android-tv'],
  ];
  const start = now - days * 24 * 3600_000;
  const outageFrom = now - 2 * 3600_000;
  const outageTo = outageFrom + 12 * 60_000;

  // Generate first, write later: the counters must end where the emulated router's own counters are,
  // otherwise the first live snapshot would look like a giant burst of traffic.
  const EMULATOR_PACKETS = [7_511_111, 2_083_333, 925_000, 14_166_667, 14_444, 18_777_777];
  const steps: Array<{ ts: number; present: Array<{ i: number; add: number }> }> = [];
  const totals = devices.map(() => 0);
  for (let ts = start; ts <= now; ts += stepMs) {
    const hour = new Date(ts).getHours();
    const present: Array<{ i: number; add: number }> = [];
    devices.forEach(([, , chance, perStep], i) => {
      if (rand() >= chance(hour)) return;
      const add = Math.floor(perStep * (0.2 + rand() * 1.6));
      totals[i]! += add;
      present.push({ i, add });
    });
    steps.push({ ts, present });
  }
  const counters = devices.map((_, i) => Math.max(0, EMULATOR_PACKETS[i]! - totals[i]!));
  // Same for bytes (about 1100 per packet), ending at the emulator's totalRx + totalTx.
  const EMULATOR_BYTES = [8_810_000_000, 2_400_000_000, 1_070_000_000, 16_600_000_000, 16_000_000, 22_400_000_000];
  const byteCounters = devices.map((_, i) => Math.max(0, EMULATOR_BYTES[i]! - totals[i]! * BYTES_PER_PACKET));

  for (const { ts, present: here } of steps) {
    const present = here.map(({ i, add }) => {
      const [mac, connection, , , hostname] = devices[i]!;
      counters[i]! += add;
      byteCounters[i]! += add * BYTES_PER_PACKET;
      return { mac, connection, ip: `192.168.0.${100 + i}`, packets: counters[i]!, bytes: byteCounters[i]!, hostname };
    });
    store.recordSnapshot(ts, present);

    const down = ts >= outageFrom && ts < outageTo;
    store.recordNet(
      ts,
      ['1.1.1.1', '8.8.8.8', '9.9.9.9'].map((target) =>
        down ? { target, ok: false } : { target, ok: true, ms: Math.round(14 + rand() * 12 + (rand() > 0.97 ? 80 : 0)) },
      ),
    );
    store.recordWan(ts, !down, down ? undefined : '10.20.30.40');
  }
}
