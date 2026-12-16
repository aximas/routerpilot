import { afterEach, describe, expect, it } from 'vitest';
import type { DriverDescriptor } from '@routerpilot/core';
import { asus, AsusDriver, createFakeAsus } from '@routerpilot/driver-asus';
import { createFakeKeenetic, KeeneticDriver, keenetic } from '@routerpilot/driver-keenetic';
import { createFakeMikroTik, MikroTikDriver, mikrotik } from '@routerpilot/driver-mikrotik';
import { createFakeOpenWrt, OpenWrtDriver, openwrt } from '@routerpilot/driver-openwrt';
import { startEmulator, tplinkArcher, type RunningEmulator } from '@routerpilot/driver-tplink';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { ConfigStore } from '../src/config.js';
import { demoWifiScan } from '../src/demo.js';
import { Redactor } from '../src/redact.js';
import { RouterService } from '../src/service.js';

describe('Redactor', () => {
  it('keeps the maker part of a MAC, hides the rest, and is consistent between mentions', () => {
    const r = new Redactor();
    const a = r.text('client 8C:85:90:3B:7E:19 and 8c-85-90-3b-7e-19 and 50:8F:4C:21:9A:C4');
    expect(a).toBe('client 8c:85:90:xx:xx:01 and 8c-85-90-xx-xx-01 and 50:8f:4c:xx:xx:02');
  });

  it('keeps private networks recognisable but hides public addresses, and leaves version numbers alone', () => {
    const r = new Redactor();
    expect(r.text('lan 192.168.0.109 gw 192.168.0.1 wan 95.214.10.7 again 192.168.0.109')).toBe('lan 192.168.0.x1 gw 192.168.0.x2 wan <public-ip-3> again 192.168.0.x1');
    expect(r.value({ firmver: '3.0.0.4', ip: '95.214.10.7' })).toEqual({ firmver: '3.0.0.4', ip: '<public-ip-3>' });
  });

  it('replaces names, network names, keys and files, but keeps field names and interface names', () => {
    const r = new Redactor({ secrets: ['192.168.0.1', 'admin'] });
    const out = r.value({
      ssid: 'HomeNet',
      'configuration.ssid': 'HomeNet-5G',
      hostName: 'Pashas-iPhone',
      'host-name': 'laptop',
      keyPassphrase: 'hunter22',
      preSharedKey: 'abcdefgh',
      wl0_ssid: 'HomeNet',
      name: 'MyPrivateDevice',
      ifname: 'wlan0',
      iface: { name: 'wifi1' },
      data: '192.168.1.5 0x1 0x2 aa:bb:cc:dd:ee:ff * br-lan\n192.168.1.6 0x1 0x2 aa:bb:cc:dd:ee:00 * br-lan\n',
      note: 'see http://192.168.0.1/ as admin',
      channel: 6,
      empty: '',
      emptySsid: '',
    }) as Record<string, unknown>;
    expect(out).toMatchObject({
      ssid: '<redacted>',
      'configuration.ssid': '<redacted>',
      hostName: '<redacted>',
      'host-name': '<redacted>',
      keyPassphrase: '<redacted>',
      preSharedKey: '<redacted>',
      wl0_ssid: '<redacted>',
      name: '<redacted>',
      ifname: 'wlan0',
      iface: { name: 'wifi1' },
      data: '<file: 2 lines, up to 6 columns>',
      note: '<redacted>',
      channel: 6,
      empty: '',
      emptySsid: '', // nothing to hide, and "it is empty" is useful to know
    });
    expect(r.text('http://192.168.0.1/cgi as admin')).toBe('http://<router>/cgi as <router>');
  });

  it('cleans object keys too (ASUS keys its client list by MAC), and cuts long lists', () => {
    const r = new Redactor();
    const out = r.value({ clients: { 'AA:BB:CC:DD:EE:FF': { ok: 1 } }, list: [1, 2, 3, 4, 5, 6, 7] }) as { clients: object; list: unknown[] };
    expect(Object.keys(out.clients)).toEqual(['aa:bb:cc:xx:xx:01']);
    expect(out.list).toHaveLength(6);
    expect(out.list[5]).toBe('… 2 more');
  });
});

let app: FastifyInstance | undefined;
let service: RouterService | undefined;
let emulator: RunningEmulator | undefined;

afterEach(async () => {
  await service?.shutdown();
  await app?.close();
  await emulator?.close();
  app = service = emulator = undefined;
});

const headers = { host: 'localhost:8787', 'x-routerpilot': '1' };

async function connectTo(descriptor: DriverDescriptor, host: string) {
  service = new RouterService({ drivers: [descriptor], config: new ConfigStore(undefined), scanWifi: demoWifiScan, discoverLan: async () => [] });
  app = await buildApp({ service });
  const res = await app.inject({ method: 'POST', url: '/api/router/connect', headers, payload: { driverId: descriptor.id, host, username: 'admin', password: 'secret' } });
  expect(res.statusCode).toBe(200);
  return app;
}

async function reportOf(a: FastifyInstance): Promise<string> {
  const res = await a.inject({ method: 'POST', url: '/api/router/report', headers });
  expect(res.statusCode).toBe(200);
  return (res.json() as { text: string }).text;
}

/** Things from the fake routers that must never reach a public issue. */
const PRIVATE = ['HomeNet', 'iPhone', 'MacBook', 'DESKTOP-HOME', 'Pasha', '8C:85:90:3B:7E:19', '3b:7e:19', '95.214.10.7', '10.20.30.40'];

describe('compatibility report', () => {
  const cases: Array<[string, () => Promise<FastifyInstance>]> = [
    ['ASUS', () => connectTo({ ...asus, create: (c) => new AsusDriver({ ...c, fetch: createFakeAsus().fetch }) }, '192.168.50.1')],
    ['Keenetic', () => connectTo({ ...keenetic, create: (c) => new KeeneticDriver({ ...c, fetch: createFakeKeenetic().fetch }) }, '192.168.1.1')],
    ['MikroTik', () => connectTo({ ...mikrotik, create: (c) => new MikroTikDriver({ ...c, fetch: createFakeMikroTik().fetch }) }, '192.168.88.1')],
    ['OpenWrt', () => connectTo({ ...openwrt, create: (c) => new OpenWrtDriver({ ...c, fetch: createFakeOpenWrt().fetch }) }, '192.168.1.1')],
  ];

  it.each(cases)('%s: explains what the driver understood, includes raw answers, and leaks nothing private', async (name, start) => {
    const text = await reportOf(await start());
    expect(text).toContain('# RouterPilot compatibility report');
    expect(text).toMatch(/\*\*devices\*\*: \d+ found/);
    expect(text).toContain('## Raw answers');
    expect(text).toContain('```json');
    for (const secret of PRIVATE) expect(text.toLowerCase(), `${name} leaked ${secret}`).not.toContain(secret.toLowerCase());
    // the router's own address and the login are gone as well
    expect(text).not.toMatch(/192\.168\.(50|1|88)\.1\b/);
  });

  it('TP-Link: still readable when the router answers an error for an object, and shows the error', async () => {
    emulator = await startEmulator({ password: 'secret' });
    const a = await connectTo(tplinkArcher, emulator.url);
    const text = await reportOf(a);
    expect(text).toContain('`LAN_HOST_ENTRY`');
    expect(text).toContain('**radios**');
    for (const secret of ['MacBook-Pro', 'DESKTOP-HOME']) expect(text).not.toContain(secret);
  });

  it('refuses without a router (409)', async () => {
    service = new RouterService({ drivers: [], config: new ConfigStore(undefined), scanWifi: demoWifiScan, discoverLan: async () => [] });
    app = await buildApp({ service });
    expect((await app.inject({ method: 'POST', url: '/api/router/report', headers })).statusCode).toBe(409);
  });

  it('a menu the router does not have is reported as FAILED inside the report, not as a failed report', async () => {
    const fake = createFakeMikroTik({ without: ['/interface/wireless', '/ip/arp'] });
    const text = await reportOf(await connectTo({ ...mikrotik, create: (c) => new MikroTikDriver({ ...c, fetch: fake.fetch }) }, '192.168.88.1'));
    expect(text).toMatch(/### `\/ip\/arp`\n\n```\nFAILED: /);
    expect(text).toMatch(/\*\*devices\*\*: \d+ found/);
  });

  it('is a POST: a plain link in another tab cannot make the router work', async () => {
    const a = await connectTo({ ...asus, create: (c) => new AsusDriver({ ...c, fetch: createFakeAsus().fetch }) }, '192.168.50.1');
    expect((await a.inject({ method: 'GET', url: '/api/router/report', headers: { host: 'localhost:8787' } })).statusCode).toBe(404);
    expect((await a.inject({ method: 'POST', url: '/api/router/report', headers: { host: 'localhost:8787' } })).statusCode).toBe(403);
  });
});
