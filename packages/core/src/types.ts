/**
 * Shared data model. Every router driver maps its vendor-specific answers
 * onto these types, so the server and the UI never need to know which
 * router they are talking to.
 */

export type Band = '2.4GHz' | '5GHz';

export type ConnectionType =
  | 'wired'
  | 'wifi-2.4'
  | 'wifi-5'
  | 'guest-2.4'
  | 'guest-5'
  | 'unknown';

export interface ConnectedDevice {
  /** Lower-case, colon separated: aa:bb:cc:dd:ee:ff */
  mac: string;
  ip?: string;
  hostname?: string;
  connection: ConnectionType;
  /** Current download rate as reported by the router, bytes/s. */
  downRate?: number;
  /** Current upload rate as reported by the router, bytes/s. */
  upRate?: number;
  /**
   * Current rate in bytes/s for routers that do not split download and upload
   * (TP-Link "Traffic Statistics" reports one number per device).
   */
  rate?: number;
  /** Total traffic since the router started counting, bytes (a counter that only grows until it is reset). */
  totalBytes?: number;
  packetsSent?: number;
  packetsReceived?: number;
}

export interface WifiRadio {
  /** Driver-specific id, opaque for the UI (for TP-Link it is the CGI stack, e.g. "1,1,0,0,0,0"). */
  id: string;
  band: Band;
  guest: boolean;
  enabled: boolean;
  ssid?: string;
  channel?: number;
  autoChannel?: boolean;
  /** Channels the router accepts for this radio, if the router reports them. */
  possibleChannels?: number[];
  /** Channel width as the router reports it, e.g. "20MHz", "Auto". */
  bandwidth?: string;
}

export interface RouterInfo {
  vendor: string;
  model: string;
  hardwareVersion?: string;
  firmwareVersion?: string;
}

export interface WanStatus {
  connected: boolean;
  ip?: string;
  gateway?: string;
  /** e.g. "dhcp", "pppoe", or the name the router gives to the connection. */
  type?: string;
}

export type Capability =
  | 'info'
  | 'wan'
  | 'devices'
  | 'traffic'
  | 'radios'
  | 'set-channel'
  | 'toggle-radio'
  | 'reboot'
  | 'raw';

export interface RouterCredentials {
  /** Base URL of the router web UI, e.g. http://192.168.0.1 */
  host: string;
  username?: string;
  password: string;
}

/**
 * The contract every router driver implements.
 *
 * Methods for capabilities the driver does not list in `capabilities` may
 * throw `NotSupportedError`. The server checks `capabilities` before calling.
 */
export interface RouterDriver {
  readonly capabilities: readonly Capability[];
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  getInfo(): Promise<RouterInfo>;
  getWan(): Promise<WanStatus>;
  getDevices(): Promise<ConnectedDevice[]>;
  getRadios(): Promise<WifiRadio[]>;
  /** `channel: 'auto'` switches the radio back to automatic channel selection. */
  setChannel(radioId: string, channel: number | 'auto'): Promise<void>;
  setRadioEnabled(radioId: string, enabled: boolean): Promise<void>;
  reboot(): Promise<void>;
  /**
   * Debug escape hatch: returns the raw vendor answer for a named object.
   * Used by contributors to add support for new firmware versions.
   */
  raw?(name: string): Promise<unknown>;
}

export interface DriverDescriptor {
  /** Stable id used in config files, e.g. "tplink-cgi-gdpr". */
  id: string;
  /** Human readable name shown in the UI. */
  name: string;
  /** Models confirmed by someone with the real device. */
  testedModels: string[];
  /** Router maker, used to group drivers in the setup form. */
  vendor?: string;
  /**
   * `tested`: confirmed on a real router by its owner.
   * `experimental`: written from the vendor's documented API and verified against an emulator only.
   */
  maturity?: 'tested' | 'experimental';
  defaultHost: string;
  defaultUsername?: string;
  /**
   * Names to pass to `driver.raw()` when the owner builds a compatibility report: the answers
   * a maintainer needs to fix this driver for a firmware nobody has tested on yet.
   */
  diagnostics?: string[];
  create(credentials: RouterCredentials): RouterDriver;
}

export class NotSupportedError extends Error {
  constructor(feature: string) {
    super(`This router driver does not support: ${feature}`);
    this.name = 'NotSupportedError';
  }
}

export class AuthError extends Error {
  constructor(message = 'Wrong router username or password') {
    super(message);
    this.name = 'AuthError';
  }
}

export function normalizeMac(mac: string): string {
  return mac.trim().toLowerCase().replace(/-/g, ':');
}
