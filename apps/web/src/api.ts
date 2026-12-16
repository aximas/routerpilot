// Types mirror apps/server/src/service.ts. Kept as plain interfaces so the
// web bundle does not pull any Node code.

export type Band = '2.4GHz' | '5GHz';
export type ConnectionType = 'wired' | 'wifi-2.4' | 'wifi-5' | 'guest-2.4' | 'guest-5' | 'unknown';
export type Mode = 'none' | 'router' | 'demo';

export interface Status {
  mode: Mode;
  driver?: { id: string; name: string };
  host?: string;
  capabilities: string[];
  savedRouter?: { driverId: string; host: string; username?: string; hasPassword: boolean };
}

export interface DriverInfo {
  id: string;
  name: string;
  vendor?: string;
  maturity: 'tested' | 'experimental';
  testedModels: string[];
  defaultHost: string;
  defaultUsername?: string;
}

export interface Device {
  mac: string;
  ip?: string;
  hostname?: string;
  name?: string;
  vendor?: string;
  icon: string;
  iconGuessed: boolean;
  group?: string;
  randomizedMac: boolean;
  connection: ConnectionType;
  downRate?: number;
  upRate?: number;
  rate?: number;
  totalBytes?: number;
  firstSeen: string;
  trusted: boolean;
  source: 'router' | 'lan';
}

export type CellState = 'online' | 'offline' | 'nodata';

export interface HistoryDevice {
  mac: string;
  name?: string;
  hostname?: string;
  vendor?: string;
  icon: string;
  group?: string;
  cells: CellState[];
  onlinePct: number;
  lastSeen: number;
}

export interface HistoryEvent {
  ts: number;
  mac: string;
  kind: 'joined' | 'left';
  name?: string;
  vendor?: string;
}

export interface HistoryOverview {
  enabled: boolean;
  since?: number;
  bucketMs?: number;
  devices?: HistoryDevice[];
  events?: HistoryEvent[];
}

export interface SeriesPoint {
  t: number;
  state: CellState;
  packets?: number;
  bytes?: number;
  down?: number;
  up?: number;
}

export interface DeviceHistory {
  enabled: boolean;
  mac: string;
  bucketMs: number;
  points: SeriesPoint[];
}

export interface Outage {
  from: number;
  to?: number;
}

export interface Monitoring {
  enabled: boolean;
  since?: number;
  bucketMs?: number;
  rounds?: number;
  uptimePct?: number;
  avgMs?: number;
  p95Ms?: number;
  latest?: { ts: number; ok: boolean; ms?: number };
  series?: Array<{ t: number; ms?: number; ok?: boolean }>;
  outages?: Outage[];
  wanOutages?: Outage[];
  wanLatest?: { ts: number; connected: boolean; ip?: string };
}

export interface Radio {
  id: string;
  band: Band;
  guest: boolean;
  enabled: boolean;
  ssid?: string;
  channel?: number;
  autoChannel?: boolean;
  possibleChannels?: number[];
  bandwidth?: string;
}

export interface ScannedNetwork {
  ssid: string;
  bssid?: string;
  channel: number;
  band: Band;
  signalDbm: number;
}

export interface ChannelReport {
  band: Band;
  scores: { channel: number; load: number; networks: number; candidate: boolean }[];
  best: number;
  bestLoad: number;
  current?: number;
  currentLoad?: number;
  improvement: 'none' | 'small' | 'big';
}

export interface WifiAnalysis {
  platform: string;
  error?: string;
  scannedAt: string;
  networks: ScannedNetwork[];
  analyses: { radio?: Radio; band: Band; report: ChannelReport }[];
}

export interface Overview {
  info?: { vendor: string; model: string; hardwareVersion?: string; firmwareVersion?: string };
  wan?: { connected: boolean; ip?: string; gateway?: string; type?: string };
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfterS?: number,
  ) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: {
        'X-RouterPilot': '1',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      // A router login can take a while (busy router, retries), but never forever.
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'TimeoutError') throw new ApiError(0, 'timeout', 'The server did not answer in 60 seconds');
    throw new ApiError(0, 'offline', 'RouterPilot server is not running');
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string; retryAfterS?: number };
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'unknown', data.message ?? res.statusText, data.retryAfterS);
  return data as T;
}

const enc = encodeURIComponent;

export const api = {
  status: () => request<Status>('GET', '/api/status'),
  drivers: () => request<DriverInfo[]>('GET', '/api/drivers'),
  connect: (body: { driverId: string; host: string; username?: string; password: string; remember: boolean }) =>
    request<{ status: Status }>('POST', '/api/router/connect', body),
  report: () => request<{ text: string }>('POST', '/api/router/report'),
  disconnect: (forget: boolean) => request<Status>('POST', '/api/router/disconnect', { forget }),
  overview: () => request<Overview>('GET', '/api/router/overview'),
  reboot: () => request('POST', '/api/router/reboot', {}),
  devices: () => request<Device[]>('GET', '/api/devices'),
  updateDevice: (mac: string, patch: { name?: string; trusted?: boolean; icon?: string | null; group?: string | null }) => request('PATCH', `/api/devices/${enc(mac)}`, patch),
  trustAll: () => request('POST', '/api/devices/trust-all', {}),
  historyDevices: (hours: number) => request<HistoryOverview>('GET', `/api/history/devices?hours=${hours}`),
  deviceHistory: (mac: string, hours: number) => request<DeviceHistory>('GET', `/api/history/devices/${enc(mac)}?hours=${hours}`),
  monitoring: (hours: number) => request<Monitoring>('GET', `/api/monitoring?hours=${hours}`),
  radios: () => request<Radio[]>('GET', '/api/radios'),
  setChannel: (id: string, channel: number | 'auto') => request('POST', `/api/radios/${enc(id)}/channel`, { channel }),
  setRadioEnabled: (id: string, enabled: boolean) => request('POST', `/api/radios/${enc(id)}/enabled`, { enabled }),
  analysis: (refresh = false) => request<WifiAnalysis>('GET', `/api/wifi/analysis${refresh ? '?refresh=1' : ''}`),
};
