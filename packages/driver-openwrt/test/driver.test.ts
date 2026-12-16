import { describe, expect, it } from 'vitest';
import { AuthError, checkDriverContract, NotSupportedError, RouterUnreachableError } from '@routerpilot/core';
import { OpenWrtDriver } from '../src/driver.js';
import { createFakeOpenWrt, type FakeOpenWrtOptions } from '../src/emulator.js';

function setup(options: FakeOpenWrtOptions = {}, password = 'secret') {
  const router = createFakeOpenWrt(options);
  const driver = new OpenWrtDriver({ host: '192.168.1.1', password, fetch: router.fetch });
  return { router, driver };
}

describe('OpenWrt driver', () => {
  it('meets the driver contract', async () => {
    const { driver } = setup();
    expect(await checkDriverContract(driver)).toEqual([]);
  });

  it('rejects a wrong password with AuthError', async () => {
    const { driver } = setup({}, 'nope');
    await expect(driver.getInfo()).rejects.toBeInstanceOf(AuthError);
  });

  it('reads router info', async () => {
    const { driver } = setup();
    expect(await driver.getInfo()).toEqual({
      vendor: 'OpenWrt',
      model: 'TP-Link Archer C7 v5',
      firmwareVersion: 'OpenWrt 24.10.0 r28427',
    });
  });

  it('reads the WAN state from the interface that has the default route', async () => {
    const { driver } = setup();
    expect(await driver.getWan()).toEqual({ connected: true, ip: '10.0.0.77', gateway: '10.0.0.1', type: 'dhcp' });
  });

  it('lists Wi-Fi clients with band, guest flag and counters, and wired ones from ARP', async () => {
    const { driver } = setup();
    const devices = new Map((await driver.getDevices()).map((d) => [d.mac, d]));

    const phone = devices.get('8c:85:90:3b:7e:19')!;
    expect(phone).toMatchObject({ connection: 'wifi-2.4', ip: '192.168.1.101', hostname: 'iPhone', packetsReceived: 1200, packetsSent: 3400, totalBytes: 4_090_000 });
    expect(devices.get('50:8f:4c:21:9a:c4')).toMatchObject({ connection: 'wifi-5', ip: '192.168.1.102' });
    expect(devices.get('12:34:56:78:9a:bc')?.connection).toBe('guest-2.4');
    expect(devices.get('00:e0:4c:68:01:33')).toMatchObject({ connection: 'wired', hostname: 'DESKTOP-HOME' });
    // Incomplete ARP entry (flags 0x0) and the WAN-side neighbour are not devices.
    expect(devices.has('aa:bb:cc:dd:ee:ff')).toBe(false);
    expect(devices.has('02:11:22:33:44:55')).toBe(false);
  });

  it('lists radios with band, channel, auto flag and allowed channels', async () => {
    const { driver } = setup();
    const radios = await driver.getRadios();
    const byId = new Map(radios.map((r) => [r.id, r]));
    expect(byId.get('default_radio0')).toMatchObject({ band: '2.4GHz', channel: 6, autoChannel: true, ssid: 'HomeNet', guest: false, enabled: true });
    expect(byId.get('default_radio0')?.possibleChannels).toEqual([1, 6, 13]);
    expect(byId.get('guest_radio0')?.guest).toBe(true);
    expect(byId.get('default_radio1')).toMatchObject({ band: '5GHz', channel: 36, autoChannel: false, bandwidth: 'VHT80' });
  });

  it('logs in again when the session expired', async () => {
    const { driver, router } = setup();
    await driver.getInfo();
    router.expireSessions();
    expect((await driver.getInfo()).vendor).toBe('OpenWrt');
  });

  it('works without optional packages (no luci-rpc, no iwinfo)', async () => {
    const { driver } = setup({ without: ['luci-rpc', 'iwinfo'] });
    const devices = await driver.getDevices();
    // Leases come from the lease file; Wi-Fi clients are unknown without iwinfo, so ARP shows them as wired.
    expect(devices.find((d) => d.mac === '8c:85:90:3b:7e:19')).toMatchObject({ hostname: 'iPhone', ip: '192.168.1.101' });
    expect(await driver.getRadios()).toHaveLength(3);
  });

  it('reboots, and refuses features it does not have', async () => {
    const { driver, router } = setup();
    await driver.reboot();
    expect(router.rebooted()).toBe(true);
    await expect(driver.setChannel('default_radio0', 1)).rejects.toBeInstanceOf(NotSupportedError);
  });

  it('answers raw ubus calls for debugging', async () => {
    const { driver } = setup();
    expect(await driver.raw('iwinfo info {"device":"phy1-ap0"}')).toMatchObject({ channel: 36 });
  });

  it('explains an unreachable router', async () => {
    const driver = new OpenWrtDriver({
      host: '192.168.1.1',
      password: 'x',
      fetch: (async () => {
        throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
      }) as typeof fetch,
    });
    const err = await driver.getInfo().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RouterUnreachableError);
    expect((err as Error).message).toContain('ECONNREFUSED');
  });
});
