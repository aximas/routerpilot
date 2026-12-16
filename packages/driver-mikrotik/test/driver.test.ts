import { describe, expect, it } from 'vitest';
import { AuthError, checkDriverContract, NotSupportedError, RouterError } from '@routerpilot/core';
import { MikroTikDriver } from '../src/driver.js';
import { createFakeMikroTik, type FakeMikroTikOptions } from '../src/emulator.js';

function setup(options: FakeMikroTikOptions = {}, password = 'secret') {
  const router = createFakeMikroTik(options);
  const driver = new MikroTikDriver({ host: '192.168.88.1', password, fetch: router.fetch });
  return { router, driver };
}

describe.each(['wifi', 'wireless'] as const)('MikroTik driver (%s package)', (stack) => {
  it('meets the driver contract', async () => {
    const { driver } = setup({ stack });
    expect(await checkDriverContract(driver)).toEqual([]);
  });

  it('lists Wi-Fi clients with band and counters, wired ones from ARP, and skips dead entries', async () => {
    const { driver } = setup({ stack });
    const devices = new Map((await driver.getDevices()).map((d) => [d.mac, d]));

    // "packets" is "sent,received" in RouterOS.
    expect(devices.get('8c:85:90:3b:7e:19')).toMatchObject({
      connection: 'wifi-2.4',
      ip: '192.168.88.101',
      hostname: 'iPhone',
      packetsSent: 3400,
      packetsReceived: 1200,
      totalBytes: 4_090_000,
    });
    expect(devices.get('50:8f:4c:21:9a:c4')?.connection).toBe('wifi-5');
    expect(devices.get('00:e0:4c:68:01:33')).toMatchObject({ connection: 'wired', hostname: 'DESKTOP-HOME' });
    expect(devices.has('aa:bb:cc:dd:ee:ff')).toBe(false); // ARP "failed"
    expect(devices.has('02:11:22:33:44:55')).toBe(false); // WAN side
    expect(devices.has('de:ad:be:ef:00:01')).toBe(false); // lease that is not bound
  });
});

describe('MikroTik driver', () => {
  it('rejects a wrong password with AuthError', async () => {
    const { driver } = setup({}, 'nope');
    await expect(driver.getInfo()).rejects.toBeInstanceOf(AuthError);
  });

  it('reads router info', async () => {
    const { driver } = setup();
    expect(await driver.getInfo()).toEqual({ vendor: 'MikroTik', model: 'C52iG-5HaxD2HaxD', firmwareVersion: 'RouterOS 7.16 (stable)' });
  });

  it('reads WAN from the active default route and the DHCP client', async () => {
    const { driver } = setup();
    expect(await driver.getWan()).toEqual({ connected: true, ip: '10.0.0.77', gateway: '10.0.0.1', type: 'dhcp' });
  });

  it('reads radios from the wifi package, including a guest network without a fixed channel', async () => {
    const { driver } = setup({ stack: 'wifi' });
    const byId = new Map((await driver.getRadios()).map((r) => [r.id, r]));
    expect(byId.get('*1')).toMatchObject({ band: '2.4GHz', channel: 6, autoChannel: false, ssid: 'HomeNet', guest: false, enabled: true });
    expect(byId.get('*2')).toMatchObject({ band: '5GHz', channel: 36, ssid: 'HomeNet-5G' });
    expect(byId.get('*3')).toMatchObject({ guest: true, autoChannel: true });
  });

  it('reads radios from the legacy wireless package and honours "disabled"', async () => {
    const { driver } = setup({ stack: 'wireless' });
    const byId = new Map((await driver.getRadios()).map((r) => [r.id, r]));
    expect(byId.get('*1')).toMatchObject({ band: '2.4GHz', channel: 6, enabled: true });
    expect(byId.get('*2')).toMatchObject({ band: '5GHz', channel: 36, enabled: false });
  });

  it('keeps working when optional menus are missing', async () => {
    const { driver } = setup({ without: ['/ip/dhcp-client', '/ip/dhcp-server/lease'] });
    expect(await driver.getWan()).toMatchObject({ connected: true, gateway: '10.0.0.1', type: 'static' });
    const devices = await driver.getDevices();
    expect(devices.find((d) => d.mac === '8c:85:90:3b:7e:19')?.hostname).toBeUndefined();
    expect(devices.length).toBeGreaterThan(0);
  });

  it('explains a RouterOS without REST', async () => {
    const { driver } = setup({ noRest: true });
    const err = await driver.getInfo().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RouterError);
    expect((err as Error).message).toContain('RouterOS 7.1');
  });

  it('reboots (the dropped connection is expected) and refuses writes it does not support', async () => {
    const { driver, router } = setup();
    await driver.reboot();
    expect(router.rebooted()).toBe(true);
    await expect(driver.setRadioEnabled('*1', false)).rejects.toBeInstanceOf(NotSupportedError);
  });

  it('answers raw REST paths for debugging', async () => {
    const { driver } = setup();
    expect(await driver.raw('/system/identity')).toEqual({ name: 'MikroTik' });
    await expect(driver.raw('system/identity')).rejects.toBeInstanceOf(RouterError);
  });
});
