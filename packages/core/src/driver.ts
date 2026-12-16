import {
  NotSupportedError,
  type Capability,
  type ConnectedDevice,
  type RouterDriver,
  type RouterInfo,
  type WanStatus,
  type WifiRadio,
} from './types.js';

/**
 * Starting point for a new driver: every method answers "not supported", so a
 * driver overrides only what its router can do and lists exactly those names
 * in `capabilities`.
 *
 *     class MyDriver extends BaseRouterDriver {
 *       readonly capabilities = ['info', 'devices'] as const;
 *       async getInfo() { ... }
 *       async getDevices() { ... }
 *     }
 */
export abstract class BaseRouterDriver implements RouterDriver {
  abstract readonly capabilities: readonly Capability[];

  async connect(): Promise<void> {
    // Most routers log in lazily on the first request.
  }

  async disconnect(): Promise<void> {
    // Nothing to release unless the router keeps a single admin session.
  }

  getInfo(): Promise<RouterInfo> {
    return unsupported('info');
  }

  getWan(): Promise<WanStatus> {
    return unsupported('wan');
  }

  getDevices(): Promise<ConnectedDevice[]> {
    return unsupported('devices');
  }

  getRadios(): Promise<WifiRadio[]> {
    return unsupported('radios');
  }

  setChannel(_radioId: string, _channel: number | 'auto'): Promise<void> {
    return unsupported('set-channel');
  }

  setRadioEnabled(_radioId: string, _enabled: boolean): Promise<void> {
    return unsupported('toggle-radio');
  }

  reboot(): Promise<void> {
    return unsupported('reboot');
  }
}

function unsupported(feature: Capability): Promise<never> {
  return Promise.reject(new NotSupportedError(feature));
}

/** The maximum latitude a driver gets before the panel treats its answers as suspect. */
export const MAX_DEVICES = 4096;

/**
 * Checks the promises every driver makes, against a driver that is connected to
 * a router (or an emulator). Returns a list of problems, empty when it is fine.
 * Driver authors call it from their tests:
 *
 *     expect(await checkDriverContract(driver)).toEqual([]);
 */
export async function checkDriverContract(driver: RouterDriver): Promise<string[]> {
  const problems: string[] = [];
  const has = (c: Capability) => driver.capabilities.includes(c);
  const isMac = (mac: string) => /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac);

  if (new Set(driver.capabilities).size !== driver.capabilities.length) problems.push('capabilities lists a name twice');

  if (has('info')) {
    const info = await driver.getInfo();
    if (!info.vendor) problems.push('getInfo: vendor is empty');
    if (!info.model) problems.push('getInfo: model is empty');
  }

  if (has('wan')) {
    const wan = await driver.getWan();
    if (typeof wan.connected !== 'boolean') problems.push('getWan: connected must be a boolean');
  }

  if (has('devices')) {
    const devices = await driver.getDevices();
    if (devices.length > MAX_DEVICES) problems.push(`getDevices: ${devices.length} devices is not believable`);
    const seen = new Set<string>();
    for (const d of devices) {
      if (!isMac(d.mac)) problems.push(`getDevices: MAC "${d.mac}" must be lower-case and colon separated`);
      if (seen.has(d.mac)) problems.push(`getDevices: MAC ${d.mac} is listed twice`);
      seen.add(d.mac);
      for (const key of ['downRate', 'upRate', 'totalBytes', 'packetsSent', 'packetsReceived'] as const) {
        const v = d[key];
        if (v !== undefined && (!Number.isFinite(v) || v < 0)) problems.push(`getDevices: ${key} of ${d.mac} must be a non-negative number`);
      }
    }
  }

  if (has('radios')) {
    const radios = await driver.getRadios();
    const ids = new Set<string>();
    for (const r of radios) {
      if (ids.has(r.id)) problems.push(`getRadios: id "${r.id}" is used twice`);
      ids.add(r.id);
      if (r.band !== '2.4GHz' && r.band !== '5GHz') problems.push(`getRadios: band of ${r.id} must be "2.4GHz" or "5GHz"`);
      if (r.channel !== undefined && !Number.isInteger(r.channel)) problems.push(`getRadios: channel of ${r.id} must be an integer`);
    }
  }

  // A capability that is not listed must refuse politely instead of doing something.
  const refusals: Array<[Capability, () => Promise<unknown>]> = [
    ['info', () => driver.getInfo()],
    ['wan', () => driver.getWan()],
    ['devices', () => driver.getDevices()],
    ['radios', () => driver.getRadios()],
    ['set-channel', () => driver.setChannel('x', 'auto')],
    ['toggle-radio', () => driver.setRadioEnabled('x', true)],
  ];
  for (const [capability, call] of refusals) {
    if (has(capability)) continue;
    const refused = await call().then(
      () => false,
      (err: unknown) => err instanceof NotSupportedError,
    );
    if (!refused) problems.push(`${capability} is not in capabilities but the method did not throw NotSupportedError`);
  }
  // reboot is not called here on purpose: a contract check must never restart a router.

  return problems;
}
