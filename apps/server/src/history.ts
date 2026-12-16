import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** One device as seen in a snapshot of the router's client list. */
export interface SampleInput {
  mac: string;
  ip?: string;
  hostname?: string;
  connection: string;
  downRate?: number;
  upRate?: number;
  /** Cumulative packet counter (sent + received) when the router reports one. */
  packets?: number;
  /** Cumulative byte counter when the router reports one: the basis of "how much did it use". */
  bytes?: number;
}

export type CellState = 'online' | 'offline' | 'nodata';

export interface DeviceTimeline {
  mac: string;
  cells: CellState[];
  onlineCells: number;
  knownCells: number;
  lastSeen: number;
  /** Latest hostname the device announced, if any. */
  hostname?: string;
}

export interface SeriesPoint {
  t: number;
  state: CellState;
  /** Packets moved during this bucket (counter deltas), when the router reports counters. */
  packets?: number;
  /** Bytes moved during this bucket (counter deltas), when the router reports a byte counter. */
  bytes?: number;
  down?: number;
  up?: number;
}

export interface PresenceEvent {
  ts: number;
  mac: string;
  kind: 'joined' | 'left';
}

export interface NetCheck {
  target: string;
  ok: boolean;
  ms?: number;
}

export interface Outage {
  from: number;
  /** Undefined while the outage is still going on. */
  to?: number;
}

export interface MonitoringReport {
  since: number;
  bucketMs: number;
  rounds: number;
  uptimePct?: number;
  avgMs?: number;
  p95Ms?: number;
  latest?: { ts: number; ok: boolean; ms?: number };
  series: Array<{ t: number; ms?: number; ok?: boolean }>;
  outages: Outage[];
  wanOutages: Outage[];
  wanLatest?: { ts: number; connected: boolean; ip?: string };
}

const RETENTION_MS = 30 * 24 * 3600 * 1000;

/** Two failed rounds in a row make an outage; one lost packet is just noise. */
const OUTAGE_MIN_ROUNDS = 2;

export class HistoryStore {
  private readonly db: DatabaseSync;
  private online = new Set<string>();
  private hasPrevious = false;

  /** `path` may be ':memory:' (demo, tests). */
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS snapshots (ts INTEGER PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS samples (
        ts INTEGER NOT NULL, mac TEXT NOT NULL, conn TEXT, ip TEXT, host TEXT, down REAL, up REAL, pkts INTEGER, bytes INTEGER
      );
      CREATE INDEX IF NOT EXISTS samples_mac_ts ON samples (mac, ts);
      CREATE INDEX IF NOT EXISTS samples_ts ON samples (ts);
      CREATE TABLE IF NOT EXISTS events (ts INTEGER NOT NULL, mac TEXT NOT NULL, kind TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS events_ts ON events (ts);
      CREATE TABLE IF NOT EXISTS net_checks (ts INTEGER NOT NULL, target TEXT NOT NULL, ok INTEGER NOT NULL, ms INTEGER);
      CREATE INDEX IF NOT EXISTS net_ts ON net_checks (ts);
      CREATE TABLE IF NOT EXISTS wan_checks (ts INTEGER PRIMARY KEY, connected INTEGER NOT NULL, ip TEXT);
    `);
    this.migrate();
    this.restoreOnlineSet();
  }

  /** Databases created by older versions lack some columns of `samples`: add them instead of failing on insert. */
  private migrate(): void {
    const have = new Set((this.db.prepare('PRAGMA table_info(samples)').all() as Array<{ name: string }>).map((c) => c.name));
    for (const [column, type] of [['host', 'TEXT'], ['bytes', 'INTEGER']] as const) {
      if (!have.has(column)) this.db.exec(`ALTER TABLE samples ADD COLUMN ${column} ${type}`);
    }
  }

  close(): void {
    if (this.db.isOpen) this.db.close();
  }

  /** After a restart, "who was online" comes from the last snapshot so joins/leaves are not invented. */
  private restoreOnlineSet(): void {
    const last = this.db.prepare('SELECT MAX(ts) AS ts FROM snapshots').get() as { ts: number | null };
    if (last.ts === null) return;
    this.hasPrevious = true;
    const rows = this.db.prepare('SELECT mac FROM samples WHERE ts = ?').all(last.ts) as Array<{ mac: string }>;
    this.online = new Set(rows.map((r) => r.mac));
  }

  // ---- devices ------------------------------------------------------------

  recordSnapshot(ts: number, devices: SampleInput[]): PresenceEvent[] {
    const events: PresenceEvent[] = [];
    const now = new Set(devices.map((d) => d.mac));
    if (this.hasPrevious) {
      for (const mac of now) if (!this.online.has(mac)) events.push({ ts, mac, kind: 'joined' });
      for (const mac of this.online) if (!now.has(mac)) events.push({ ts, mac, kind: 'left' });
    }

    this.db.exec('BEGIN');
    try {
      this.db.prepare('INSERT OR REPLACE INTO snapshots (ts) VALUES (?)').run(ts);
      const insert = this.db.prepare('INSERT INTO samples (ts, mac, conn, ip, host, down, up, pkts, bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
      for (const d of devices) {
        insert.run(ts, d.mac, d.connection, d.ip ?? null, d.hostname ?? null, d.downRate ?? null, d.upRate ?? null, d.packets ?? null, d.bytes ?? null);
      }
      const addEvent = this.db.prepare('INSERT INTO events (ts, mac, kind) VALUES (?, ?, ?)');
      for (const e of events) addEvent.run(e.ts, e.mac, e.kind);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    this.online = now;
    this.hasPrevious = true;
    return events;
  }

  /** Online / offline / no-data cell per bucket for every device seen in the window. */
  timelines(since: number, bucketMs: number, now: number): DeviceTimeline[] {
    const count = Math.max(1, Math.ceil((now - since) / bucketMs));
    const bucket = (ts: number) => Math.min(count - 1, Math.max(0, Math.floor((ts - since) / bucketMs)));

    const recorded = new Set<number>();
    for (const r of this.db.prepare('SELECT ts FROM snapshots WHERE ts >= ?').all(since) as Array<{ ts: number }>) recorded.add(bucket(r.ts));

    const byMac = new Map<string, { seen: Set<number>; last: number }>();
    const rows = this.db.prepare('SELECT mac, ts FROM samples WHERE ts >= ? ORDER BY ts').all(since) as Array<{ mac: string; ts: number }>;
    for (const r of rows) {
      const entry = byMac.get(r.mac) ?? { seen: new Set<number>(), last: 0 };
      entry.seen.add(bucket(r.ts));
      entry.last = r.ts;
      byMac.set(r.mac, entry);
    }

    const hostOf = this.db.prepare("SELECT host FROM samples WHERE mac = ? AND host IS NOT NULL AND host NOT IN ('', 'Unknown') ORDER BY ts DESC LIMIT 1");
    return [...byMac.entries()].map(([mac, { seen, last }]) => {
      const cells: CellState[] = [];
      let onlineCells = 0;
      let knownCells = 0;
      for (let i = 0; i < count; i++) {
        if (seen.has(i)) {
          cells.push('online');
          onlineCells++;
          knownCells++;
        } else if (recorded.has(i)) {
          cells.push('offline');
          knownCells++;
        } else {
          cells.push('nodata');
        }
      }
      const host = (hostOf.get(mac) as { host: string } | undefined)?.host;
      return { mac, cells, onlineCells, knownCells, lastSeen: last, hostname: host };
    });
  }

  series(mac: string, since: number, bucketMs: number, now: number): SeriesPoint[] {
    const count = Math.max(1, Math.ceil((now - since) / bucketMs));
    const bucket = (ts: number) => Math.min(count - 1, Math.max(0, Math.floor((ts - since) / bucketMs)));

    const recorded = new Set<number>();
    for (const r of this.db.prepare('SELECT ts FROM snapshots WHERE ts >= ?').all(since) as Array<{ ts: number }>) recorded.add(bucket(r.ts));

    const points: SeriesPoint[] = Array.from({ length: count }, (_, i) => ({ t: since + i * bucketMs, state: recorded.has(i) ? 'offline' : 'nodata' }));
    const sums = points.map(() => ({ down: 0, up: 0, n: 0, hasRate: false }));

    // Start from the samples just before the window so the first delta is not lost.
    const before = this.db.prepare('SELECT pkts, bytes FROM samples WHERE mac = ? AND ts < ? ORDER BY ts DESC LIMIT 1').get(mac, since) as
      | { pkts: number | null; bytes: number | null }
      | undefined;
    let prevPackets: number | null = before?.pkts ?? null;
    let prevBytes: number | null = before?.bytes ?? null;

    const rows = this.db.prepare('SELECT ts, down, up, pkts, bytes FROM samples WHERE mac = ? AND ts >= ? ORDER BY ts').all(mac, since) as Array<{
      ts: number;
      down: number | null;
      up: number | null;
      pkts: number | null;
      bytes: number | null;
    }>;
    // A counter that went down means the device reconnected (or the router reset it): count from zero.
    const delta = (now: number, prev: number | null) => (prev === null ? 0 : now >= prev ? now - prev : now);
    for (const r of rows) {
      const i = bucket(r.ts);
      const p = points[i]!;
      p.state = 'online';
      if (r.pkts !== null) {
        p.packets = (p.packets ?? 0) + delta(r.pkts, prevPackets);
        prevPackets = r.pkts;
      }
      if (r.bytes !== null) {
        p.bytes = (p.bytes ?? 0) + delta(r.bytes, prevBytes);
        prevBytes = r.bytes;
      }
      if (r.down !== null || r.up !== null) {
        const s = sums[i]!;
        s.down += r.down ?? 0;
        s.up += r.up ?? 0;
        s.n++;
        s.hasRate = true;
      }
    }
    points.forEach((p, i) => {
      const s = sums[i]!;
      if (s.hasRate && s.n) {
        p.down = s.down / s.n;
        p.up = s.up / s.n;
      }
    });
    return points;
  }

  recentEvents(limit: number): PresenceEvent[] {
    return this.db.prepare('SELECT ts, mac, kind FROM events ORDER BY ts DESC, rowid DESC LIMIT ?').all(limit) as unknown as PresenceEvent[];
  }

  // ---- internet monitoring -----------------------------------------------

  recordNet(ts: number, checks: NetCheck[]): void {
    const insert = this.db.prepare('INSERT INTO net_checks (ts, target, ok, ms) VALUES (?, ?, ?, ?)');
    this.db.exec('BEGIN');
    try {
      for (const c of checks) insert.run(ts, c.target, c.ok ? 1 : 0, c.ms ?? null);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  recordWan(ts: number, connected: boolean, ip?: string): void {
    this.db.prepare('INSERT OR REPLACE INTO wan_checks (ts, connected, ip) VALUES (?, ?, ?)').run(ts, connected ? 1 : 0, ip ?? null);
  }

  monitoring(since: number, bucketMs: number, now: number): MonitoringReport {
    const rows = this.db.prepare('SELECT ts, ok, ms FROM net_checks WHERE ts >= ? ORDER BY ts').all(since) as Array<{
      ts: number;
      ok: number;
      ms: number | null;
    }>;

    // A round is every target checked at the same moment: it passes when any target answered.
    const rounds: Array<{ ts: number; ok: boolean; ms?: number }> = [];
    for (const r of rows) {
      let round = rounds[rounds.length - 1];
      if (!round || round.ts !== r.ts) {
        round = { ts: r.ts, ok: false };
        rounds.push(round);
      }
      if (r.ok) {
        round.ok = true;
        if (r.ms !== null) round.ms = round.ms === undefined ? r.ms : Math.min(round.ms, r.ms);
      }
    }

    const okMs = rounds.filter((r) => r.ok && r.ms !== undefined).map((r) => r.ms!);
    const sorted = [...okMs].sort((a, b) => a - b);

    const count = Math.max(1, Math.ceil((now - since) / bucketMs));
    const buckets: Array<{ sum: number; n: number; failed: number }> = Array.from({ length: count }, () => ({ sum: 0, n: 0, failed: 0 }));
    for (const r of rounds) {
      const b = buckets[Math.min(count - 1, Math.max(0, Math.floor((r.ts - since) / bucketMs)))]!;
      if (r.ok && r.ms !== undefined) {
        b.sum += r.ms;
        b.n++;
      } else if (!r.ok) {
        b.failed++;
      }
    }
    const series = buckets.map((b, i) => ({
      t: since + i * bucketMs,
      ms: b.n ? Math.round(b.sum / b.n) : undefined,
      // Any failed round marks the bucket: an outage shorter than a bucket must still be visible.
      ok: b.failed ? false : b.n ? true : undefined,
    }));

    const wan = this.db.prepare('SELECT ts, connected, ip FROM wan_checks WHERE ts >= ? ORDER BY ts').all(since) as Array<{
      ts: number;
      connected: number;
      ip: string | null;
    }>;
    const lastWan = wan[wan.length - 1];

    const last = rounds[rounds.length - 1];
    return {
      since,
      bucketMs,
      rounds: rounds.length,
      uptimePct: rounds.length ? Math.round((rounds.filter((r) => r.ok).length / rounds.length) * 1000) / 10 : undefined,
      avgMs: okMs.length ? Math.round(okMs.reduce((a, b) => a + b, 0) / okMs.length) : undefined,
      p95Ms: sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : undefined,
      latest: last ? { ts: last.ts, ok: last.ok, ms: last.ms } : undefined,
      series,
      outages: findOutages(rounds.map((r) => ({ ts: r.ts, good: r.ok }))),
      wanOutages: findOutages(wan.map((w) => ({ ts: w.ts, good: w.connected === 1 }))),
      wanLatest: lastWan ? { ts: lastWan.ts, connected: lastWan.connected === 1, ip: lastWan.ip ?? undefined } : undefined,
    };
  }

  prune(now: number): void {
    const cutoff = now - RETENTION_MS;
    for (const table of ['samples', 'snapshots', 'events', 'net_checks', 'wan_checks']) {
      this.db.prepare(`DELETE FROM ${table} WHERE ts < ?`).run(cutoff);
    }
  }
}

/** Runs of failed checks (at least OUTAGE_MIN_ROUNDS long) become outages ending at the next good check. */
export function findOutages(points: Array<{ ts: number; good: boolean }>): Outage[] {
  const outages: Outage[] = [];
  let start: number | undefined;
  let failed = 0;
  for (const p of points) {
    if (!p.good) {
      if (start === undefined) start = p.ts;
      failed++;
    } else {
      if (start !== undefined && failed >= OUTAGE_MIN_ROUNDS) outages.push({ from: start, to: p.ts });
      start = undefined;
      failed = 0;
    }
  }
  if (start !== undefined && failed >= OUTAGE_MIN_ROUNDS) outages.push({ from: start });
  return outages;
}

/** Bucket length so a window shows about 96 cells, never finer than the sampling period. */
export function bucketFor(hours: number, minMs = 5 * 60_000): number {
  const raw = (hours * 3600_000) / 96;
  return Math.max(minMs, Math.ceil(raw / minMs) * minMs);
}
