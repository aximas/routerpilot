import { afterEach, describe, expect, it } from 'vitest';
import type { DriverDescriptor } from '@routerpilot/core';
import { asus, AsusDriver, createFakeAsus } from '@routerpilot/driver-asus';
import { createFakeKeenetic, KeeneticDriver, keenetic } from '@routerpilot/driver-keenetic';
import { createFakeMikroTik, MikroTikDriver, mikrotik } from '@routerpilot/driver-mikrotik';
import { createFakeOpenWrt, OpenWrtDriver, openwrt } from '@routerpilot/driver-openwrt';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { allDrivers } from '../src/drivers.js';
import { ConfigStore } from '../src/config.js';
import { demoWifiScan } from '../src/demo.js';
import { RouterService } from '../src/service.js';

let app: FastifyInstance | undefined;
let service: RouterService | undefined;

afterEach(async () => {
  await service?.shutdown();
  await app?.close();
});

const headers = { host: 'localhost:8787', 'x-routerpilot': '1' };

async function start(descriptors: DriverDescriptor[]) {
  service = new RouterService({ drivers: descriptors, config: new ConfigStore(undefined), scanWifi: demoWifiScan, discoverLan: async () => [] });
  app = await buildApp({ service });
  return app;
}

const connect = (a: FastifyInstance, driverId: string, password = 'secret') =>
  a.inject({ method: 'POST', url: '/api/router/connect', headers, payload: { driverId, host: '192.168.1.1', password } });

describe('driver registry', () => {
  it('lists every driver once, with vendor and maturity', async () => {
    const a = await start(allDrivers);
    const list = (await a.inject({ method: 'GET', url: '/api/drivers', headers: { host: 'localhost:8787' } })).json() as Array<{ id: string; vendor?: string; maturity: string }>;
    expect(new Set(list.map((d) => d.id)).size).toBe(list.length);
    expect(list.map((d) => d.vendor)).toEqual(expect.arrayContaining(['TP-Link', 'OpenWrt', 'MikroTik', 'Keenetic', 'ASUS']));
    expect(list.find((d) => d.id === openwrt.id)?.maturity).toBe('experimental');
    expect(list.find((d) => d.id === 'tplink-archer-gdpr')?.maturity).toBe('tested');
  });
});

describe('new drivers through the API', () => {
  it('OpenWrt: connect, devices, radios', async () => {
    const fake = createFakeOpenWrt();
    const a = await start([{ ...openwrt, create: (c) => new OpenWrtDriver({ ...c, fetch: fake.fetch }) }]);

    expect((await connect(a, openwrt.id)).statusCode).toBe(200);
    const devices = (await a.inject({ method: 'GET', url: '/api/devices', headers: { host: 'localhost:8787' } })).json() as Array<{ mac: string; icon: string; connection: string }>;
    expect(devices.find((d) => d.mac === '8c:85:90:3b:7e:19')).toMatchObject({ connection: 'wifi-2.4', icon: 'phone' });
    const radios = (await a.inject({ method: 'GET', url: '/api/radios', headers: { host: 'localhost:8787' } })).json() as unknown[];
    expect(radios).toHaveLength(3);
  });

  it('OpenWrt: a wrong password is a 401, not a crash', async () => {
    const fake = createFakeOpenWrt();
    const a = await start([{ ...openwrt, create: (c) => new OpenWrtDriver({ ...c, fetch: fake.fetch }) }]);
    const res = await connect(a, openwrt.id, 'wrong');
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: 'auth' });
  });

  it('MikroTik: connect and read devices', async () => {
    const fake = createFakeMikroTik();
    const a = await start([{ ...mikrotik, create: (c) => new MikroTikDriver({ ...c, fetch: fake.fetch }) }]);
    expect((await connect(a, mikrotik.id)).statusCode).toBe(200);
    const devices = (await a.inject({ method: 'GET', url: '/api/devices', headers: { host: 'localhost:8787' } })).json() as Array<{ mac: string }>;
    expect(devices.map((d) => d.mac)).toContain('8c:85:90:3b:7e:19');
  });

  it('Keenetic: connect (challenge sign-in) and read devices', async () => {
    const fake = createFakeKeenetic();
    const a = await start([{ ...keenetic, create: (c) => new KeeneticDriver({ ...c, fetch: fake.fetch }) }]);
    expect((await connect(a, keenetic.id)).statusCode).toBe(200);
    const devices = (await a.inject({ method: 'GET', url: '/api/devices', headers: { host: 'localhost:8787' } })).json() as Array<{ mac: string; connection: string }>;
    expect(devices.find((d) => d.mac === '50:8f:4c:21:9a:c4')?.connection).toBe('wifi-5');
    expect((await connect(a, keenetic.id, 'wrong')).statusCode).toBe(401);
  });

  it('ASUS: connect, read devices, and a captcha is not reported as a wrong password', async () => {
    const fake = createFakeAsus();
    const a = await start([{ ...asus, create: (c) => new AsusDriver({ ...c, fetch: fake.fetch }) }]);
    expect((await connect(a, asus.id)).statusCode).toBe(200);
    const devices = (await a.inject({ method: 'GET', url: '/api/devices', headers: { host: 'localhost:8787' } })).json() as Array<{ mac: string; connection: string }>;
    expect(devices.find((d) => d.mac === '50:8f:4c:21:9a:c4')?.connection).toBe('wifi-5');
    expect((await connect(a, asus.id, 'wrong')).statusCode).toBe(401);

    const locked = createFakeAsus({ captcha: true });
    const b = await start([{ ...asus, create: (c) => new AsusDriver({ ...c, fetch: locked.fetch }) }]);
    const res = await connect(b, asus.id);
    expect(res.statusCode).toBe(502);
    expect(res.json().message).toMatch(/captcha/);
  });

  it('reports an unreachable router as "unreachable" with the cause', async () => {
    const dead = (async () => {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
    }) as typeof fetch;
    const a = await start([{ ...openwrt, create: (c) => new OpenWrtDriver({ ...c, fetch: dead }) }]);
    const res = await connect(a, openwrt.id);
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ error: 'unreachable' });
    expect(res.json().message).toContain('ECONNREFUSED');
  });

  it('a router-side error that is not a network problem is reported as "router"', async () => {
    const fake = createFakeMikroTik({ noRest: true });
    const a = await start([{ ...mikrotik, create: (c) => new MikroTikDriver({ ...c, fetch: fake.fetch }) }]);
    const res = await connect(a, mikrotik.id);
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ error: 'router' });
  });
});
