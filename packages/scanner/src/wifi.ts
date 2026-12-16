/**
 * Scans the air with the Wi-Fi adapter of the computer RouterPilot runs on.
 * Works with any router: we only listen, we never touch the router here.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { bandForChannel, percentToDbm, type ScannedNetwork } from '@routerpilot/core';

const run = promisify(execFile);

export interface WifiScanResult {
  platform: NodeJS.Platform;
  networks: ScannedNetwork[];
  /** Human readable reason when scanning is not possible. */
  error?: string;
}

const CHANNEL_KEYS = /^(channel|канал|kanal|kanaal|canal|canale|kanał)$/i;

/** Parses `netsh wlan show networks mode=bssid` (Windows). Handles English and Russian output. */
export function parseNetsh(text: string): ScannedNetwork[] {
  const networks: ScannedNetwork[] = [];
  let ssid = '';
  let current: Partial<ScannedNetwork> | undefined;

  const flush = () => {
    if (current?.channel && current.signalDbm !== undefined) {
      networks.push({
        ssid,
        bssid: current.bssid,
        channel: current.channel,
        band: bandForChannel(current.channel),
        signalDbm: current.signalDbm,
      });
    }
    current = undefined;
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    const ssidMatch = /^SSID\s+\d+\s*:\s?(.*)$/i.exec(line);
    if (ssidMatch) {
      flush();
      ssid = ssidMatch[1]!.trim();
      continue;
    }
    const bssidMatch = /^BSSID\s+\d+\s*:\s*([0-9a-f]{2}(?::[0-9a-f]{2}){5})/i.exec(line);
    if (bssidMatch) {
      flush();
      current = { bssid: bssidMatch[1]!.toLowerCase() };
      continue;
    }
    if (!current) continue;
    const kv = /^([^:]+?)\s*:\s*(.+)$/.exec(line);
    if (!kv) continue;
    const key = kv[1]!.trim();
    const value = kv[2]!.trim();
    const percent = /^(\d{1,3})\s*%$/.exec(value);
    if (percent) current.signalDbm = percentToDbm(Number(percent[1]));
    else if (CHANNEL_KEYS.test(key) && /^\d+$/.test(value)) current.channel = Number(value);
  }
  flush();
  return networks;
}

/** Parses `nmcli -t -f SSID,BSSID,CHAN,SIGNAL dev wifi list` (Linux NetworkManager). */
export function parseNmcli(text: string): ScannedNetwork[] {
  const networks: ScannedNetwork[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const fields = line.split(/(?<!\\):/).map((f) => f.replace(/\\:/g, ':').replace(/\\\\/g, '\\'));
    if (fields.length < 4) continue;
    const [ssid, bssid, chan, signal] = fields;
    const channel = Number(chan);
    if (!channel || Number.isNaN(Number(signal))) continue;
    networks.push({
      ssid: ssid ?? '',
      bssid: bssid?.toLowerCase(),
      channel,
      band: bandForChannel(channel),
      signalDbm: percentToDbm(Number(signal)),
    });
  }
  return networks;
}

interface ProfilerNetwork {
  _name?: string;
  spairport_network_channel?: string | number;
  spairport_signal_noise?: string;
}

/** Parses `system_profiler SPAirPortDataType -json` (macOS). macOS hides BSSIDs, so we only get SSID/channel/signal. */
export function parseSystemProfiler(json: string): ScannedNetwork[] {
  const data = JSON.parse(json) as { SPAirPortDataType?: { spairport_airport_interfaces?: Record<string, unknown>[] }[] };
  const networks: ScannedNetwork[] = [];
  for (const root of data.SPAirPortDataType ?? []) {
    for (const iface of root.spairport_airport_interfaces ?? []) {
      const list: ProfilerNetwork[] = [];
      const current = iface.spairport_current_network_information as ProfilerNetwork | undefined;
      if (current) list.push(current);
      list.push(...((iface.spairport_airport_other_local_wireless_networks as ProfilerNetwork[] | undefined) ?? []));
      for (const n of list) {
        const channel = Number.parseInt(String(n.spairport_network_channel ?? ''), 10);
        const dbm = Number.parseInt(/(-?\d+)\s*dBm/.exec(n.spairport_signal_noise ?? '')?.[1] ?? '', 10);
        if (!channel || Number.isNaN(dbm)) continue;
        networks.push({ ssid: n._name ?? '', channel, band: bandForChannel(channel), signalDbm: dbm });
      }
    }
  }
  return networks;
}

export async function scanWifi(platform: NodeJS.Platform = process.platform): Promise<WifiScanResult> {
  try {
    if (platform === 'win32') {
      const { stdout } = await run('netsh', ['wlan', 'show', 'networks', 'mode=bssid'], { timeout: 15_000, windowsHide: true });
      const networks = parseNetsh(stdout);
      if (!networks.length && /location|местополож/i.test(stdout)) {
        return { platform, networks, error: 'windows-location' };
      }
      return { platform, networks };
    }
    if (platform === 'darwin') {
      const { stdout } = await run('system_profiler', ['SPAirPortDataType', '-json'], { timeout: 30_000, maxBuffer: 20 * 1024 * 1024 });
      return { platform, networks: parseSystemProfiler(stdout) };
    }
    if (platform === 'linux') {
      const { stdout } = await run('nmcli', ['-t', '-f', 'SSID,BSSID,CHAN,SIGNAL', 'dev', 'wifi', 'list', '--rescan', 'auto'], {
        timeout: 20_000,
      });
      return { platform, networks: parseNmcli(stdout) };
    }
    return { platform, networks: [], error: 'unsupported-platform' };
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stdout?: string };
    if (e.code === 'ENOENT') return { platform, networks: [], error: 'no-scan-tool' };
    if (platform === 'win32' && /location|местополож/i.test(e.stdout ?? '')) {
      return { platform, networks: [], error: 'windows-location' };
    }
    return { platform, networks: [], error: e.message };
  }
}
