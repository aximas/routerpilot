import { connect } from 'node:net';
import type { ConnectedDevice, WanStatus } from '@routerpilot/core';
import type { HistoryStore, NetCheck } from './history.js';

export interface Collected {
  devices?: ConnectedDevice[];
  wan?: WanStatus;
}

export interface RecorderOptions {
  /** How often a snapshot of the router is stored. Each one costs a short admin login on the router. */
  intervalMs: number;
  /** Asks the router for a fresh snapshot. Returns undefined when there is no router to ask. */
  collect: () => Promise<Collected | undefined>;
  now?: () => number;
}

/** Writes who is online (and the WAN state) into the history, with as few router logins as possible. */
export class Recorder {
  private timer: NodeJS.Timeout | undefined;
  private lastDevicesAt = 0;
  private lastWanAt = 0;
  private lastWarning = new Map<string, number>();
  private busy = false;
  private readonly now: () => number;

  constructor(
    private readonly store: HistoryStore,
    private readonly options: RecorderOptions,
  ) {
    this.now = options.now ?? Date.now;
  }

  start(): void {
    // Check twice per period so a tick that lands just early is not skipped for a whole period.
    this.timer = setInterval(() => void this.tick(), Math.max(1000, Math.floor(this.options.intervalMs / 2)));
    this.timer.unref?.();
    void this.tick();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /**
   * The panel already fetches the device list every few seconds; storing those
   * answers (at most once per interval) means no extra logins while it is open.
   */
  offer(data: Collected): void {
    const now = this.now();
    if (data.devices && now - this.lastDevicesAt >= this.options.intervalMs * 0.9) {
      this.lastDevicesAt = now;
      this.store.recordSnapshot(now, data.devices.map(toSample));
    }
    if (data.wan && now - this.lastWanAt >= this.options.intervalMs * 0.9) {
      this.lastWanAt = now;
      this.store.recordWan(now, data.wan.connected, data.wan.ip);
    }
  }

  /** Collects now if the last stored snapshot is older than the interval. */
  async tick(): Promise<void> {
    const now = this.now();
    const due = now - this.lastDevicesAt >= this.options.intervalMs * 0.9;
    if (!due || this.busy) return;
    this.busy = true;
    try {
      const data = await this.options.collect();
      if (data) this.offer(data);
      this.store.prune(now);
    } catch (err) {
      this.warn(err);
    } finally {
      this.busy = false;
    }
  }

  /** A router that is busy or off is normal for a background job: say so once in a while, not every minute. */
  private warn(err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    const now = this.now();
    if (now - (this.lastWarning.get(message) ?? 0) < 30 * 60_000) return;
    this.lastWarning.set(message, now);
    console.warn(`[history] snapshot skipped: ${message}`);
  }
}

function toSample(d: ConnectedDevice) {
  const hasPackets = d.packetsSent !== undefined || d.packetsReceived !== undefined;
  return {
    mac: d.mac,
    ip: d.ip,
    hostname: d.hostname,
    connection: d.connection,
    downRate: d.downRate,
    upRate: d.upRate,
    packets: hasPackets ? (d.packetsSent ?? 0) + (d.packetsReceived ?? 0) : undefined,
    bytes: d.totalBytes,
  };
}

// ---- internet monitoring ----------------------------------------------------

export type PingFn = (target: string, timeoutMs: number) => Promise<NetCheck>;

/**
 * "Ping" over TCP: ICMP needs privileges on most systems, opening a connection
 * to a public DNS server does not and measures the same thing (is the internet there, how slow).
 */
export const tcpPing: PingFn = (target, timeoutMs) =>
  new Promise((resolve) => {
    const [host, port] = target.includes(':') && !target.includes('::') ? target.split(':') : [target, '443'];
    const started = performance.now();
    const socket = connect({ host: host!, port: Number(port) });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve({ target, ok, ms: ok ? Math.max(1, Math.round(performance.now() - started)) : undefined });
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });

export const DEFAULT_TARGETS = ['1.1.1.1', '8.8.8.8', '9.9.9.9'];

export interface MonitorOptions {
  targets: string[];
  intervalMs: number;
  ping?: PingFn;
  timeoutMs?: number;
  now?: () => number;
}

export class Monitor {
  private timer: NodeJS.Timeout | undefined;
  private readonly ping: PingFn;
  private readonly now: () => number;

  constructor(
    private readonly store: HistoryStore,
    private readonly options: MonitorOptions,
  ) {
    this.ping = options.ping ?? tcpPing;
    this.now = options.now ?? Date.now;
  }

  start(): void {
    this.timer = setInterval(() => void this.tick(), this.options.intervalMs);
    this.timer.unref?.();
    void this.tick();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  async tick(): Promise<void> {
    const ts = this.now();
    try {
      const checks = await Promise.all(this.options.targets.map((t) => this.ping(t, this.options.timeoutMs ?? 2500)));
      this.store.recordNet(ts, checks);
    } catch (err) {
      console.warn(`[monitor] check failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
