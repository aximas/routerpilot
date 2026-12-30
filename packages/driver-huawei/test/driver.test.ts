import { describe, expect, it } from 'vitest';
import { AuthError, checkDriverContract } from '@routerpilot/core';
import { HuaweiLockedError } from '../src/client.js';
import { HuaweiDriver, parseCalls } from '../src/driver.js';
import { createFakeHuawei, type FakeHuaweiOptions } from '../src/emulator.js';

function setup(options: FakeHuaweiOptions = {}, password = 'secret') {
  const router = createFakeHuawei(options);
  const driver = new HuaweiDriver({ host: 'http://192.168.100.1/', password, fetch: router.fetch });
  return { router, driver };
}

describe('Huawei EchoLife driver', () => {
  it('meets the driver contract', async () => {
    expect(await checkDriverContract(setup().driver)).toEqual([]);
  });

  it('signs in with a token and base64 password; a wrong password is an AuthError', async () => {
    const ok = setup();
    await expect(ok.driver.getInfo()).resolves.toMatchObject({ vendor: 'Huawei', model: 'EG8145V5' });
    expect(ok.router.logins()).toBe(1);
    await expect(setup({}, 'nope').driver.getInfo()).rejects.toBeInstanceOf(AuthError);
  });

  it('explains the lock-out after wrong passwords, using what the login page reports', async () => {
    const { driver } = setup({ lockAfter: 2 }, 'nope');
    await expect(driver.getInfo()).rejects.toBeInstanceOf(AuthError); // first wrong try
    await expect(driver.getInfo()).rejects.toBeInstanceOf(HuaweiLockedError); // the second one locks the terminal
    await expect(driver.getInfo()).rejects.toThrow(/another 60 s/);
  });

  it('reads model and firmware', async () => {
    expect(await setup().driver.getInfo()).toEqual({ vendor: 'Huawei', model: 'EG8145V5', firmwareVersion: 'V5R020C10S115' });
  });

  it('lists online devices with connection type, skipping offline ones, decoding escaped names', async () => {
    const { driver } = setup();
    const devices = await driver.getDevices();
    expect(devices.map((d) => d.mac)).toEqual(['f0:18:98:4a:11:02', '8c:85:90:3b:7e:19', '00:e0:4c:68:01:33', '50:8f:4c:21:9a:c4']);
    expect(devices[0]).toEqual({ mac: 'f0:18:98:4a:11:02', ip: '192.168.100.2', hostname: 'Pasha-MacBook', connection: 'wifi-5' });
    expect(devices[1]?.connection).toBe('wifi-2.4');
    expect(devices[2]?.connection).toBe('wired');
    expect(devices[3]?.hostname).toBe('Printer');
  });

  it('signs in again by itself when the session is lost', async () => {
    const { router, driver } = setup({ expireAfter: 1 });
    await driver.getDevices();
    await expect(driver.getDevices()).resolves.toHaveLength(4);
    expect(router.logins()).toBe(2);
  });

  it('raw returns a page, and refuses anything that is not a page path', async () => {
    const { driver } = setup();
    expect(await driver.raw('/html/bbsp/common/GetLanUserDevInfo.asp')).toContain('USERDevice');
    await expect(driver.raw('/login.cgi')).rejects.toThrow(/path of a page/);
    await expect(driver.raw('http://evil.example/x.asp')).rejects.toThrow(/path of a page/);
  });

  it('parses calls with single quotes, escapes and commas inside strings', () => {
    expect(parseCalls(`x = new T('a','b,c',"d\\x41");`, 'T')).toEqual([['a', 'b,c', 'dA']]);
  });
});
