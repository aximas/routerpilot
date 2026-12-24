import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { Monitor, Recorder } from '../src/collector.js';
import { bucketFor, findOutages, HistoryStore } from '../src/history.js';
import { guessIcon } from '../src/icons.js';
import { DEMO_DEVICES, seedDemoHistory } from '../src/demo.js';

const MIN = 60_000;
let store: HistoryStore;
afterEach(() => store?.close());

const dev = (mac: string, packets?: number) => ({ mac, connection: 'wifi-5', packets });

describe('presence history', () => {
  it('tells online, offline and no-data apart', () => {
    store = new HistoryStore(':memory:');
    const t0 = 1_000_000_000_000;
    store.recordSnapshot(t0, [dev('aa:aa:aa:aa:aa:01'), dev('aa:aa:aa:aa:aa:02')]);
    store.recordSnapshot(t0 + 10 * MIN, [dev('aa:aa:aa:aa:aa:01')]);
    // Nothing recorded between 20 and 30 minutes: the server was off, that is not "offline".
    store.recordSnapshot(t0 + 30 * MIN, [dev('aa:aa:aa:aa:aa:01')]);

    const rows = store.timelines(t0, 10 * MIN, t0 + 40 * MIN);
    const one = rows.find((r) => r.mac === 'aa:aa:aa:aa:aa:01')!;
    const two = rows.find((r) => r.mac === 'aa:aa:aa:aa:aa:02')!;
    expect(one.cells).toEqual(['online', 'online', 'nodata', 'online']);
    expect(two.cells).toEqual(['online', 'offline', 'nodata', 'offline']);
    expect(two.onlineCells).toBe(1);
  });

  it('records joins and leaves, but not for the very first snapshot', () => {
    store = new HistoryStore(':memory:');
    expect(store.recordSnapshot(1000, [dev('aa:aa:aa:aa:aa:01')])).toEqual([]);
    const events = store.recordSnapshot(2000, [dev('aa:aa:aa:aa:aa:02')]);
    expect(events.map((e) => `${e.kind}:${e.mac}`).sort()).toEqual(['joined:aa:aa:aa:aa:aa:02', 'left:aa:aa:aa:aa:aa:01']);
    expect(store.recentEvents(5)).toHaveLength(2);
  });

  it('counts packets as counter deltas and survives a counter reset', () => {
    store = new HistoryStore(':memory:');
    const t0 = 5_000_000;
    const mac = 'aa:aa:aa:aa:aa:01';
    store.recordSnapshot(t0, [dev(mac, 100)]);
    store.recordSnapshot(t0 + MIN, [dev(mac, 160)]);
    store.recordSnapshot(t0 + 2 * MIN, [dev(mac, 30)]); // device reconnected
    const pts = store.series(mac, t0, MIN, t0 + 3 * MIN);
    expect(pts.map((p) => p.packets)).toEqual([0, 60, 30]);
    expect(pts.every((p) => p.state === 'online')).toBe(true);
  });

  it('does not invent joins after a restart', () => {
    store = new HistoryStore(':memory:');
    store.recordSnapshot(1000, [dev('aa:aa:aa:aa:aa:01')]);
    // Same database, new process: simulated by a second store on the same in-memory file is impossible,
    // so check the first-run rule directly: a snapshot identical to the last one yields no events.
    expect(store.recordSnapshot(2000, [dev('aa:aa:aa:aa:aa:01')])).toEqual([]);
  });
});

describe('byte counters and old databases', () => {
  it('counts bytes per bucket as counter deltas, and counts from zero after a reset', () => {
    store = new HistoryStore(':memory:');
    const t0 = 7_000_000;
    const mac = 'aa:aa:aa:aa:aa:01';
    const at = (ts: number, bytes: number) => store.recordSnapshot(ts, [{ mac, connection: 'wifi-5', bytes }]);
    at(t0, 1_000);
    at(t0 + MIN, 6_000);
    at(t0 + 2 * MIN, 500); // reset
    const pts = store.series(mac, t0, MIN, t0 + 3 * MIN);
    expect(pts.map((p) => p.bytes)).toEqual([0, 5_000, 500]);
  });

  it('upgrades a database made by an older version instead of failing on insert', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rp-'));
    try {
      const path = join(dir, 'old.db');
      const old = new DatabaseSync(path);
      old.exec('CREATE TABLE snapshots (ts INTEGER PRIMARY KEY); CREATE TABLE samples (ts INTEGER NOT NULL, mac TEXT NOT NULL, conn TEXT, ip TEXT, down REAL, up REAL, pkts INTEGER);');
      old.close();

      store = new HistoryStore(path);
      expect(() => store.recordSnapshot(1000, [{ mac: 'aa:aa:aa:aa:aa:01', connection: 'wired', hostname: 'pc', bytes: 5 }])).not.toThrow();
      expect(store.timelines(0, 1000, 2000)[0]?.hostname).toBe('pc');
    } finally {
      store?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('internet monitoring', () => {
  it('needs two failed rounds in a row for an outage', () => {
    const p = (ts: number, good: boolean) => ({ ts, good });
    expect(findOutages([p(1, true), p(2, false), p(3, true)])).toEqual([]);
    expect(findOutages([p(1, true), p(2, false), p(3, false), p(4, true)])).toEqual([{ from: 2, to: 4 }]);
    expect(findOutages([p(1, true), p(2, false), p(3, false)])).toEqual([{ from: 2 }]);
  });

  it('summarises uptime and latency; a round passes when any target answers', () => {
    store = new HistoryStore(':memory:');
    const t0 = 10_000_000;
    store.recordNet(t0, [{ target: 'a', ok: true, ms: 20 }, { target: 'b', ok: false }]);
    store.recordNet(t0 + MIN, [{ target: 'a', ok: false }, { target: 'b', ok: false }]);
    store.recordNet(t0 + 2 * MIN, [{ target: 'a', ok: false }, { target: 'b', ok: false }]);
    store.recordNet(t0 + 3 * MIN, [{ target: 'a', ok: true, ms: 40 }, { target: 'b', ok: true, ms: 30 }]);
    const r = store.monitoring(t0, MIN, t0 + 4 * MIN);
    expect(r.rounds).toBe(4);
    expect(r.uptimePct).toBe(50);
    expect(r.avgMs).toBe(25); // 20 and min(40, 30)
    expect(r.outages).toEqual([{ from: t0 + MIN, to: t0 + 3 * MIN }]);
  });

  it('Monitor stores one round per tick', async () => {
    store = new HistoryStore(':memory:');
    let now = 20_000_000;
    const monitor = new Monitor(store, {
      targets: ['x', 'y'],
      intervalMs: MIN,
      now: () => now,
      ping: async (target) => ({ target, ok: target === 'x', ms: target === 'x' ? 12 : undefined }),
    });
    await monitor.tick();
    now += MIN;
    await monitor.tick();
    const r = store.monitoring(20_000_000, MIN, now + MIN);
    expect(r.rounds).toBe(2);
    expect(r.uptimePct).toBe(100);
    expect(r.avgMs).toBe(12);
  });
});

describe('Recorder', () => {
  it('stores panel answers at most once per interval', () => {
    store = new HistoryStore(':memory:');
    let now = 30_000_000;
    const recorder = new Recorder(store, { intervalMs: 5 * MIN, collect: async () => undefined, now: () => now });
    const device = { mac: 'aa:aa:aa:aa:aa:01', connection: 'wired' as const };
    recorder.offer({ devices: [device] });
    now += 10_000; // the panel polls every 10 s
    recorder.offer({ devices: [device] });
    now += 10_000;
    recorder.offer({ devices: [device] });
    expect(store.timelines(now - 20_000 - MIN, 20_000, now)[0]?.onlineCells).toBe(1);
    now += 5 * MIN;
    recorder.offer({ devices: [device] });
    expect(store.timelines(now - 10 * MIN, MIN, now).reduce((n, t) => n + t.onlineCells, 0)).toBe(2);
  });

  it('asks the router only when the last snapshot is old', async () => {
    store = new HistoryStore(':memory:');
    let now = 40_000_000;
    let asked = 0;
    const recorder = new Recorder(store, {
      intervalMs: 5 * MIN,
      now: () => now,
      collect: async () => {
        asked++;
        return { devices: [] };
      },
    });
    await recorder.tick();
    now += MIN;
    await recorder.tick();
    expect(asked).toBe(1);
    now += 5 * MIN;
    await recorder.tick();
    expect(asked).toBe(2);
  });

  it('keeps going when the router is busy', async () => {
    store = new HistoryStore(':memory:');
    const recorder = new Recorder(store, {
      intervalMs: MIN,
      collect: async () => {
        throw new Error('Another administrator is logged in');
      },
    });
    await expect(recorder.tick()).resolves.toBeUndefined();
  });
});

describe('demo history and helpers', () => {
  it('seeds a believable history', () => {
    store = new HistoryStore(':memory:');
    const now = Date.now();
    seedDemoHistory(store, now);
    expect(store.timelines(now - 24 * 3600_000, bucketFor(24), now).length).toBe(DEMO_DEVICES.length);
    const report = store.monitoring(now - 24 * 3600_000, bucketFor(24, 60_000), now);
    expect(report.outages).toHaveLength(1);
    // the week view also holds the night outage from two days ago
    expect(store.monitoring(now - 7 * 24 * 3600_000, bucketFor(168, 60_000), now).outages).toHaveLength(2);
    expect(report.uptimePct).toBeGreaterThan(95);
  });

  it('guesses device icons from names', () => {
    expect(guessIcon('chuangmi.camera.026c02')).toBe('camera');
    expect(guessIcon('AutoPack_Sweeper')).toBe('vacuum');
    expect(guessIcon('ravshans-iPhone')).toBe('phone');
    expect(guessIcon('Mac')).toBe('laptop');
    expect(guessIcon(undefined, 'Espressif')).toBe('plug');
    expect(guessIcon('Unknown')).toBe('other');
  });
});
