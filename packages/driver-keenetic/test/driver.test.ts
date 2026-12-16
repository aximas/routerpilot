import { describe, expect, it } from 'vitest';
import { AuthError, checkDriverContract } from '@routerpilot/core';
import { KeeneticDriver } from '../src/driver.js';
import { createFakeKeenetic, type FakeKeeneticOptions } from '../src/emulator.js';

function setup(options: FakeKeeneticOptions = {}, password = 'secret') {
  const router = createFakeKeenetic(options);
  const driver = new KeeneticDriver({ host: '192.168.1.1', password, fetch: router.fetch });
  return { router, driver };
}

describe.each([false, true])('Keenetic driver (hotspot wrapped: %s)', (wrapped) => {
  it('meets the driver contract', async () => {
    const { driver } = setup({ wrapped });
    expect(await checkDriverContract(driver)).toEqual([]);
  });

  it('lists active hosts with band, wired ones, byte totals, and skips idle hosts', async () => {
    const { driver } = setup({ wrapped });
    const devices = new Map((await driver.getDevices()).map((d) => [d.mac, d]));
    expect(devices.get('8c:85:90:3b:7e:19')).toMatchObject({ connection: 'wifi-2.4', ip: '192.168.1.101', hostname: 'iPhone', totalBytes: 5_900_000 });
    expect(devices.get('50:8f:4c:21:9a:c4')?.connection).toBe('wifi-5');
    expect(devices.get('00:e0:4c:68:01:33')).toMatchObject({ connection: 'wired', hostname: 'DESKTOP-HOME' });
    expect(devices.has('de:ad:be:ef:00:01')).toBe(false);
  });
});

describe('Keenetic driver', () => {
  it('signs in with the challenge and rejects a wrong password with AuthError', async () => {
    const ok = setup();
    await expect(ok.driver.getInfo()).resolves.toMatchObject({ vendor: 'Keenetic' });
    expect(ok.router.logins()).toBe(1);

    const bad = setup({}, 'nope');
    await expect(bad.driver.getInfo()).rejects.toBeInstanceOf(AuthError);
  });

  it('reads router info', async () => {
    const { driver } = setup();
    expect(await driver.getInfo()).toEqual({ vendor: 'Keenetic', model: 'Keenetic Giga (KN-1010)', hardwareVersion: 'KN-1010', firmwareVersion: '4.2.3' });
  });

  it('reads WAN from the default-gateway interface', async () => {
    const { driver } = setup();
    expect(await driver.getWan()).toEqual({ connected: true, ip: '10.20.30.40', gateway: '10.20.30.1', type: 'dhcp' });
  });

  it('reads Wi-Fi networks (not the radios behind them), with band, channel and guest flag', async () => {
    const { driver } = setup();
    const radios = await driver.getRadios();
    expect(radios).toHaveLength(3);
    const byId = new Map(radios.map((r) => [r.id, r]));
    expect(byId.get('WifiMaster0/AccessPoint0')).toMatchObject({ band: '2.4GHz', channel: 6, ssid: 'HomeNet', guest: false, enabled: true });
    expect(byId.get('WifiMaster1/AccessPoint0')).toMatchObject({ band: '5GHz', channel: 36, autoChannel: false });
    expect(byId.get('WifiMaster0/AccessPoint1')).toMatchObject({ guest: true, enabled: false, autoChannel: true });
  });

  it('signs in again by itself when the session expires', async () => {
    const { driver, router } = setup({ expireAfter: 1 });
    await driver.getInfo();
    await driver.getWan();
    expect(router.logins()).toBe(2);
  });

  it('reboots, and raw() reads any command', async () => {
    const { driver, router } = setup();
    await driver.reboot();
    expect(router.rebooted()).toBe(true);
    expect(await driver.raw('show/version')).toMatchObject({ hw_id: 'KN-1010' });
    await expect(driver.raw('show; rm -rf')).rejects.toThrow(/command path/);
  });

  it('says so when the device is not a Keenetic', async () => {
    const html = (async () => new Response('<html>hi</html>', { status: 200 })) as typeof fetch;
    const driver = new KeeneticDriver({ host: '192.168.1.1', password: 'x', fetch: html });
    await expect(driver.getInfo()).rejects.toThrow(/not answer with JSON/);
  });
});
