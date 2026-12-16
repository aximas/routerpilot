import type { Band } from './types.js';

/** One access point seen in the air by the computer's Wi-Fi adapter. */
export interface ScannedNetwork {
  ssid: string;
  bssid?: string;
  channel: number;
  band: Band;
  signalDbm: number;
}

export interface ChannelScore {
  channel: number;
  /** Interference load: 0 = empty air, ~1 = one strong neighbour on this exact channel. */
  load: number;
  /** Networks sitting exactly on this channel. */
  networks: number;
  /** True for channels we are willing to recommend (e.g. 1/6/11 on 2.4 GHz). */
  candidate: boolean;
}

export type Improvement = 'none' | 'small' | 'big';

export interface ChannelReport {
  band: Band;
  scores: ChannelScore[];
  best: number;
  bestLoad: number;
  current?: number;
  currentLoad?: number;
  /** How much switching from `current` to `best` is expected to help. */
  improvement: Improvement;
}

export interface AnalyzeOptions {
  band: Band;
  /** Channels the router accepts. When given, only these can be recommended. */
  allowedChannels?: number[];
  /** The router's current channel, used to decide whether switching is worth it. */
  current?: number;
  /** Our own networks must not count as interference. */
  ignoreSsids?: string[];
  ignoreBssids?: string[];
}

const ALL_24 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
/** Non-overlapping channels; every phone and laptop supports them. */
const PREFERRED_24 = [1, 6, 11];

const ALL_5 = [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128, 132, 136, 140, 144, 149, 153, 157, 161, 165];
/** Non-DFS channels: no radar checks, so the router never has to jump away. */
const PREFERRED_5 = [36, 40, 44, 48, 149, 153, 157, 161];

export function bandForChannel(channel: number): Band {
  return channel <= 14 ? '2.4GHz' : '5GHz';
}

/** Windows and NetworkManager report signal as 0-100 %; this is their own mapping back to dBm. */
export function percentToDbm(percent: number): number {
  const p = Math.max(0, Math.min(100, percent));
  return Math.round(p / 2 - 100);
}

/** How much a neighbour disturbs us, from its signal strength: -30 dBm ≈ 1, -95 dBm ≈ 0. */
export function signalWeight(dbm: number): number {
  return Math.max(0.02, Math.min(1, (dbm + 95) / 65));
}

/** 2.4 GHz channels are 5 MHz apart but ~20 MHz wide, so channels less than 5 apart overlap. */
function overlap24(a: number, b: number): number {
  const d = Math.abs(a - b);
  return d >= 5 ? 0 : (5 - d) / 5;
}

/** 5 GHz neighbours using 40/80 MHz widths also occupy the channels around them. */
function block5(ch: number): number {
  if (ch >= 149) return 20 + Math.floor((ch - 149) / 16);
  if (ch >= 100) return 10 + Math.floor((ch - 100) / 16);
  return Math.floor((ch - 36) / 16);
}

function overlap5(a: number, b: number): number {
  if (a === b) return 1;
  return block5(a) === block5(b) ? 0.35 : 0;
}

const round = (n: number) => Math.round(n * 100) / 100;

export function analyzeChannels(networks: ScannedNetwork[], options: AnalyzeOptions): ChannelReport {
  const { band } = options;
  const ignoreSsids = new Set((options.ignoreSsids ?? []).filter(Boolean));
  const ignoreBssids = new Set((options.ignoreBssids ?? []).map((b) => b.toLowerCase()));

  const neighbours = networks.filter(
    (n) =>
      n.band === band &&
      !ignoreSsids.has(n.ssid) &&
      !(n.bssid && ignoreBssids.has(n.bssid.toLowerCase())),
  );

  const all = band === '2.4GHz' ? ALL_24 : ALL_5;
  const overlap = band === '2.4GHz' ? overlap24 : overlap5;

  const allowed = options.allowedChannels?.length ? new Set(options.allowedChannels) : undefined;
  const preferred = (band === '2.4GHz' ? PREFERRED_24 : PREFERRED_5).filter((c) => !allowed || allowed.has(c));
  // If the router allows none of our preferred channels, fall back to whatever it allows.
  const candidates = new Set(preferred.length ? preferred : allowed ? [...allowed] : all);

  const channels = [...new Set([...all, ...(allowed ?? [])])].sort((a, b) => a - b);

  const scores: ChannelScore[] = channels.map((channel) => {
    let load = 0;
    let count = 0;
    for (const n of neighbours) {
      load += signalWeight(n.signalDbm) * overlap(channel, n.channel);
      if (n.channel === channel) count++;
    }
    return { channel, load: round(load), networks: count, candidate: candidates.has(channel) };
  });

  const current = options.current;
  const currentLoad = current !== undefined ? scores.find((s) => s.channel === current)?.load : undefined;

  let bestScore = scores.filter((s) => s.candidate).sort((a, b) => a.load - b.load || a.channel - b.channel)[0];
  if (!bestScore) throw new Error(`No channels to analyze for ${band}`);

  // Do not make people switch for a marginal gain: every switch drops connected devices for a moment.
  let improvement: Improvement = 'none';
  if (currentLoad !== undefined && current !== undefined) {
    const gain = currentLoad - bestScore.load;
    if (gain < 0.15) {
      const currentScore = scores.find((s) => s.channel === current);
      if (currentScore) bestScore = currentScore;
    } else {
      improvement = gain >= 0.5 || bestScore.load <= currentLoad * 0.5 ? 'big' : 'small';
    }
  }

  return {
    band,
    scores,
    best: bestScore.channel,
    bestLoad: bestScore.load,
    current,
    currentLoad,
    improvement,
  };
}
