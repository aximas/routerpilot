import { describe, expect, it } from 'vitest';
import { AuthError, checkDriverContract } from '@routerpilot/core';
import { AsusLockedError } from '../src/client.js';
import { AsusDriver } from '../src/driver.js';
import { createFakeAsus, type FakeAsusOptions } from '../src/emulator.js';

function setup(options: FakeAsusOptions = {}, password = 'secret') {
  const router = createFakeAsus(options);
  const driver = new AsusDriver({ host: '192.168.50.1', password, fetch: router.fetch });
  return { router, driver };
}

describe('ASUS driver', () => {
  it('meets the driver contract', async () => {
    const { driver } = setup();
    expect(await checkDriverContract(driver)).toEqual([]);
  });

  it('signs in with base64 credentials and the ASUS user agent, and rejects a wrong password with AuthError', async () => {
    const ok = setup();
    await expect(ok.driver.getInfo()).resolves.toMatchObject({ vendor: 'ASUS' });
    expect(ok.router.logins()).toBe(1);
    await expect(setup({}, 'nope').driver.getInfo()).rejects.toBeInstanceOf(AuthError);
  });

  it('explains a captcha / lock-out instead of calling the password wrong', async () => {
    const { driver } = setup({ captcha: true });
    await expect(driver.getInfo()).rejects.toBeInstanceOf(AsusLockedError);
    await expect(driver.getInfo()).rejects.toThrow(/captcha/);
  });

  it('reads router info', async () => {
    const { driver } = setup();
    expect(await driver.getInfo()).toEqual({ vendor: 'ASUS', model: 'RT-AX88U', firmwareVersion: '3.0.0.4.388_24198' });
  });

  it('reads WAN state', async () => {
    const { driver } = setup();
    expect(await driver.getWan()).toEqual({ connected: true, ip: '95.214.10.7', gateway: '95.214.10.1', type: 'dhcp' });
  });

  it('lists online clients with band from isWL, prefers the nickname, skips the router itself and offline clients', async () => {
    const { driver } = setup();
    const devices = new Map((await driver.getDevices()).map((d) => [d.mac, d]));
    expect(devices.get('8c:85:90:3b:7e:19')).toMatchObject({ connection: 'wifi-2.4', ip: '192.168.50.20', hostname: 'Pasha iPhone' });
    expect(devices.get('50:8f:4c:21:9a:c4')?.connection).toBe('wifi-5');
    expect(devices.get('00:e0:4c:68:01:33')).toMatchObject({ connection: 'wired', hostname: 'DESKTOP-HOME' });
    expect(devices.has('50:c7:bf:8a:2c:01')).toBe(false); // the router
    expect(devices.has('de:ad:be:ef:00:01')).toBe(false); // offline
    expect(devices.size).toBe(3); // "maclist" and "ClientAPILevel" are not clients
  });

  it('reads radios and guest networks, skipping interfaces the router does not have', async () => {
    const { driver } = setup();
    const radios = await driver.getRadios();
    const byId = new Map(radios.map((r) => [r.id, r]));
    expect(radios).toHaveLength(3);
    expect(byId.get('wl0')).toMatchObject({ band: '2.4GHz', channel: 6, ssid: 'HomeNet', guest: false, enabled: true, autoChannel: false });
    expect(byId.get('wl1')).toMatchObject({ band: '5GHz', channel: 36 });
    expect(byId.get('wl0.1')).toMatchObject({ guest: true, enabled: true, ssid: 'HomeNet-Guest', band: '2.4GHz' });
  });

  it('signs in again by itself when the token stops working', async () => {
    const { driver, router } = setup({ expireAfter: 1 });
    await driver.getInfo();
    await driver.getWan();
    expect(router.logins()).toBe(2);
  });

  it('reboots, and raw() reads a hook but refuses anything else', async () => {
    const { driver, router } = setup();
    await driver.reboot();
    expect(router.rebooted()).toBe(true);
    expect(await driver.raw('nvram_get(productid)')).toEqual({ productid: 'RT-AX88U' });
    await expect(driver.raw('nvram_get(a);reboot()')).rejects.toThrow(/hook/);
  });

  it('says so when the device is not an ASUS', async () => {
    const html = (async () => new Response('<html>hi</html>', { status: 404 })) as typeof fetch;
    const driver = new AsusDriver({ host: '192.168.50.1', password: 'x', fetch: html });
    await expect(driver.getInfo()).rejects.toThrow(/AsusWRT/);
  });
});
