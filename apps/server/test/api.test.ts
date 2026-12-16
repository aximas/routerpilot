import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startEmulator, tplinkArcher, drivers, TpLinkError, type RunningEmulator } from '@routerpilot/driver-tplink';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { ConfigStore } from '../src/config.js';
import { demoWifiScan } from '../src/demo.js';
import { RouterService } from '../src/service.js';
import { cleanVendorName, isRandomizedMac, lookupVendor } from '../src/vendor.js';

let emulator: RunningEmulator;
let app: FastifyInstance;
let service: RouterService;

const post = (url: string, payload?: object) =>
  app.inject({ method: 'POST', url, payload, headers: { host: 'localhost:8787', 'x-routerpilot': '1' } });
const get = (url: string) => app.inject({ method: 'GET', url, headers: { host: 'localhost:8787' } });

beforeEach(async () => {
  emulator = await startEmulator({ password: 'admin' });
  const config = new ConfigStore(undefined);
  service = new RouterService({ drivers, config, scanWifi: demoWifiScan, discoverLan: async () => [] });
  app = await buildApp({ service });
});

afterEach(async () => {
  await service.shutdown();
  await app.close();
  await emulator.close();
});

describe('security', () => {
  it('rejects foreign Host headers (DNS rebinding)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/status', headers: { host: 'evil.example:8787' } });
    expect(res.statusCode).toBe(403);
  });

  it('rejects state-changing requests without the panel header (CSRF)', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/router/reboot', headers: { host: 'localhost:8787' } });
    expect(res.statusCode).toBe(403);
  });
});

describe('API', () => {
  it('connects to a router and reports a wrong password clearly', async () => {
    const bad = await post('/api/router/connect', { driverId: tplinkArcher.id, host: emulator.url, password: 'nope' });
    expect(bad.statusCode).toBe(401);

    const ok = await post('/api/router/connect', { driverId: tplinkArcher.id, host: emulator.url, password: 'admin' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().info.model).toBe('Archer C50');
    expect((await get('/api/status')).json().mode).toBe('router');
  });

  it('lists devices with vendors and flags newcomers after the first visit', async () => {
    await post('/api/router/connect', { driverId: tplinkArcher.id, host: emulator.url, password: 'admin' });
    const first = (await get('/api/devices')).json();
    expect(first.every((d: { trusted: boolean }) => d.trusted)).toBe(true);
    expect(first.find((d: { hostname?: string }) => d.hostname === 'MacBook-Pro').vendor).toBe('Apple');

    emulator.state.hosts.push({ mac: 'DE:AD:2B:77:10:5F', ip: '192.168.0.117', hostName: '', connType: 1, totalRx: 0, totalTx: 0 });
    const second = (await get('/api/devices')).json();
    const stranger = second.find((d: { mac: string }) => d.mac === 'de:ad:2b:77:10:5f');
    expect(stranger).toMatchObject({ trusted: false, randomizedMac: true });
    expect(second[0].mac).toBe('de:ad:2b:77:10:5f'); // untrusted first

    await app.inject({
      method: 'PATCH',
      url: '/api/devices/de:ad:2b:77:10:5f',
      payload: { name: 'Телефон соседа', trusted: true },
      headers: { host: 'localhost:8787', 'x-routerpilot': '1' },
    });
    const third = (await get('/api/devices')).json();
    expect(third.find((d: { mac: string }) => d.mac === 'de:ad:2b:77:10:5f')).toMatchObject({ name: 'Телефон соседа', trusted: true });
  });

  it('analyzes channels, ignores our own SSID and applies the recommendation', async () => {
    await post('/api/router/connect', { driverId: tplinkArcher.id, host: emulator.url, password: 'admin' });
    const analysis = (await get('/api/wifi/analysis')).json();
    expect(analysis.networks.some((n: { ssid: string }) => n.ssid === 'TP-Link_8A2C')).toBe(false);

    const r24 = analysis.analyses.find((a: { band: string }) => a.band === '2.4GHz');
    expect(r24.report.current).toBe(6);
    expect(r24.report.improvement).toBe('big');
    expect(r24.report.best).not.toBe(6);

    const res = await post(`/api/radios/${encodeURIComponent(r24.radio.id)}/channel`, { channel: r24.report.best });
    expect(res.statusCode).toBe(200);
    expect(emulator.state.radios[0]?.attrs.channel).toBe(String(r24.report.best));
  });

  it('logs out of the router right away when it answers with an error, and still shows the error', async () => {
    await post('/api/router/connect', { driverId: 'tplink-archer-gdpr', host: emulator.url, username: 'admin', password: 'admin', remember: false });
    const driver = (service as unknown as { driver: { getRadios: () => Promise<unknown>; disconnect: () => Promise<void> } }).driver;
    let loggedOut = 0;
    const realDisconnect = driver.disconnect.bind(driver);
    driver.disconnect = async () => {
      loggedOut++;
      await realDisconnect();
    };
    driver.getRadios = async () => {
      throw new TpLinkError('Router answered HTTP 500 for LAN_WLAN', 500);
    };

    const res = await get('/api/radios');
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ error: 'router', message: expect.stringContaining('HTTP 500 for LAN_WLAN') });
    await new Promise((r) => setTimeout(r, 50));
    expect(loggedOut).toBe(1);
  });

  it('does not try to log out when the router cannot be reached at all', async () => {
    await post('/api/router/connect', { driverId: 'tplink-archer-gdpr', host: emulator.url, username: 'admin', password: 'admin', remember: false });
    const driver = (service as unknown as { driver: { getRadios: () => Promise<unknown>; disconnect: () => Promise<void> } }).driver;
    let loggedOut = 0;
    driver.disconnect = async () => void loggedOut++;
    driver.getRadios = async () => {
      throw new TpLinkError('Cannot reach the router at http://x/cgi_gdpr: terminated');
    };
    expect((await get('/api/radios')).statusCode).toBe(502);
    await new Promise((r) => setTimeout(r, 50));
    expect(loggedOut).toBe(0);
  });

  it('answers 409 when no router is connected', async () => {
    expect((await get('/api/radios')).statusCode).toBe(409);
  });
});

describe('vendor helpers', () => {
  it('cleans vendor names and detects private MACs', () => {
    expect(cleanVendorName('Apple, Inc.\n1 Infinite Loop')).toBe('Apple');
    expect(cleanVendorName('REALTEK SEMICONDUCTOR CORP.')).toBe('Realtek');
    expect(lookupVendor('00:e0:4c:68:01:33')).toBe('Realtek');
    expect(isRandomizedMac('de:ad:2b:77:10:5f')).toBe(true);
    expect(isRandomizedMac('f0:18:98:4a:11:02')).toBe(false);
  });
});
