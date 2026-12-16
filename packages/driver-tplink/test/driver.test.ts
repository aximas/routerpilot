import { afterEach, describe, expect, it } from 'vitest';
import { AuthError } from '@routerpilot/core';
import { TpLinkCgiGdprDriver, parseChannelList } from '../src/driver.js';
import { startEmulator, type RunningEmulator } from '../src/emulator.js';
import { encodeActs, parseActResponse } from '../src/protocol.js';
import type { RsaMode } from '../src/crypto.js';

let emulator: RunningEmulator | undefined;
let driver: TpLinkCgiGdprDriver | undefined;

afterEach(async () => {
  await driver?.disconnect();
  await emulator?.close();
  driver = undefined;
  emulator = undefined;
});

async function setup(rsaMode: RsaMode = 'pkcs1', password = 'secret') {
  emulator = await startEmulator({ password, rsaMode });
  driver = new TpLinkCgiGdprDriver({ host: emulator.url, password: 'secret', rsaMode, idleLogoutMs: 50 });
  return { emulator, driver };
}

describe('protocol', () => {
  it('encodes acts the way the web UI does', () => {
    expect(encodeActs([{ type: 5, oid: 'LAN_WLAN', attrs: ['enable', 'X_TP_Band'] }, { type: 7, oid: 'ACT_REBOOT' }])).toBe(
      '5&7\r\n[LAN_WLAN#0,0,0,0,0,0#0,0,0,0,0,0]0,2\r\nenable\r\nX_TP_Band\r\n[ACT_REBOOT#0,0,0,0,0,0#0,0,0,0,0,0]1,0\r\n\r\n',
    );
  });

  it('parses multi-object answers and keeps the stack', () => {
    const res = parseActResponse('[1,1,0,0,0,0]0\nenable=1\nSSID=a=b\n[1,2,0,0,0,0]0\nenable=0\n[error]0\n');
    expect(res.error).toBe(0);
    expect(res.results.get(0)).toEqual([
      { stack: '1,1,0,0,0,0', attrs: { enable: '1', SSID: 'a=b' } },
      { stack: '1,2,0,0,0,0', attrs: { enable: '0' } },
    ]);
  });

  it('parses channel lists in all firmware formats', () => {
    expect(parseChannelList('1-13')).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(parseChannelList('36-48,149')).toEqual([36, 40, 44, 48, 149]);
    expect(parseChannelList('')).toBeUndefined();
  });
});

describe.each<RsaMode>(['pkcs1', 'raw'])('TP-Link driver against the emulator (%s RSA)', (rsaMode) => {
  it('logs in and reads router info', async () => {
    const { driver } = await setup(rsaMode);
    const info = await driver.getInfo();
    expect(info.model).toBe('Archer C50');
    expect(info.firmwareVersion).toContain('Build');
  });

  it('rejects a wrong password with AuthError', async () => {
    const { driver } = await setup(rsaMode, 'another-password');
    await expect(driver.getInfo()).rejects.toBeInstanceOf(AuthError);
  });

  it('lists devices with connection type, traffic and normalized MACs', async () => {
    const { driver } = await setup(rsaMode);
    const devices = await driver.getDevices();
    expect(devices).toHaveLength(6);
    const mac = devices.find((d) => d.hostname === 'MacBook-Pro');
    expect(mac).toMatchObject({ mac: 'f0:18:98:4a:11:02', connection: 'wifi-5', ip: '192.168.0.100' });
    expect(mac?.totalBytes).toBeGreaterThan(0);
    expect(mac?.rate).toBeGreaterThanOrEqual(0);
    expect(devices.find((d) => d.hostname === 'DESKTOP-HOME')?.connection).toBe('wired');
  });

  it('turns currBytes into bytes per second using the statistics interval of the router', async () => {
    emulator = await startEmulator({ password: 'secret', statsInterval: 4 });
    driver = new TpLinkCgiGdprDriver({ host: emulator.url, password: 'secret', rsaMode: 'pkcs1', idleLogoutMs: 50 });
    const devices = await driver.getDevices();
    // currBytes is a whole number, so currBytes / 4 is a multiple of 0.25; dividing by 10 would not be.
    for (const d of devices) expect(Math.abs(d.rate! * 4 - Math.round(d.rate! * 4))).toBeLessThan(1e-6);
    expect(devices.some((d) => (d.rate ?? 0) > 0)).toBe(true);
  });

  it('matches traffic entries by IP when the router leaves macAddress empty', async () => {
    emulator = await startEmulator({ password: 'secret', statsWithoutMac: true });
    driver = new TpLinkCgiGdprDriver({ host: emulator.url, password: 'secret', rsaMode: 'pkcs1', idleLogoutMs: 50 });
    const devices = await driver.getDevices();
    expect(devices.every((d) => d.totalBytes !== undefined && d.rate !== undefined)).toBe(true);
  });
});

describe('TP-Link driver features', () => {
  it('reads Wi-Fi radios including guest networks', async () => {
    const { driver } = await setup();
    const radios = await driver.getRadios();
    const main = radios.filter((r) => !r.guest);
    expect(main.map((r) => [r.band, r.channel])).toEqual([
      ['2.4GHz', 6],
      ['5GHz', 36],
    ]);
    expect(main[0]?.possibleChannels).toContain(13);
    expect(radios.filter((r) => r.guest)).toHaveLength(2);
  });

  it('changes the channel and turns auto channel off', async () => {
    const { driver, emulator } = await setup();
    await driver.setChannel('1,1,0,0,0,0', 11);
    expect(emulator.state.radios[0]?.attrs).toMatchObject({ channel: '11', autoChannelEnable: '0' });
    await driver.setChannel('1,1,0,0,0,0', 'auto');
    expect(emulator.state.radios[0]?.attrs.autoChannelEnable).toBe('1');
  });

  it('refuses channels the router does not allow', async () => {
    const { driver } = await setup();
    await expect(driver.setChannel('1,2,0,0,0,0', 165)).rejects.toThrow(/not allowed/);
  });

  it('toggles the guest network', async () => {
    const { driver, emulator } = await setup();
    const guest = (await driver.getRadios()).find((r) => r.guest && r.band === '2.4GHz')!;
    await driver.setRadioEnabled(guest.id, true);
    expect(emulator.state.guest['1']).toBe(true);
  });

  it('reads WAN status', async () => {
    const { driver } = await setup();
    expect(await driver.getWan()).toMatchObject({ connected: true, ip: '10.24.181.57' });
  });

  it('reboots and logs in again afterwards', async () => {
    const { driver, emulator } = await setup();
    await driver.reboot();
    expect(emulator.state.rebootCount).toBe(1);
    expect((await driver.getInfo()).model).toBe('Archer C50');
  });

  it('logs out when idle so the owner can still open the router web page', async () => {
    const { driver } = await setup();
    await driver.getInfo();
    await new Promise((r) => setTimeout(r, 120));
    // After the idle logout a new request must transparently log in again.
    expect((await driver.getInfo()).model).toBe('Archer C50');
  });

  it('handles parallel calls without breaking the session', async () => {
    const { driver } = await setup();
    const [info, devices, radios] = await Promise.all([driver.getInfo(), driver.getDevices(), driver.getRadios()]);
    expect(info.model).toBe('Archer C50');
    expect(devices.length).toBeGreaterThan(0);
    expect(radios.length).toBeGreaterThan(0);
  });
});
