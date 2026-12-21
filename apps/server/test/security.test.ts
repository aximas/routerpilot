import { afterEach, describe, expect, it } from 'vitest';
import { asus, AsusDriver, createFakeAsus } from '@routerpilot/driver-asus';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { ConfigStore } from '../src/config.js';
import { demoWifiScan } from '../src/demo.js';
import { RouterService } from '../src/service.js';

let app: FastifyInstance | undefined;
let service: RouterService | undefined;

afterEach(async () => {
  await service?.shutdown();
  await app?.close();
  app = service = undefined;
});

const headers = { host: 'localhost:8787', 'x-routerpilot': '1' };

async function connected(): Promise<FastifyInstance> {
  const descriptor = { ...asus, create: (c: Parameters<typeof asus.create>[0]) => new AsusDriver({ ...c, fetch: createFakeAsus().fetch }) };
  service = new RouterService({ drivers: [descriptor], config: new ConfigStore(undefined), scanWifi: demoWifiScan, discoverLan: async () => [] });
  app = await buildApp({ service });
  const res = await app.inject({ method: 'POST', url: '/api/router/connect', headers, payload: { driverId: descriptor.id, host: '192.168.50.1', username: 'admin', password: 'secret' } });
  expect(res.statusCode).toBe(200);
  return app;
}

describe('security headers', () => {
  it('forbids framing and third-party content, on API answers and on errors alike', async () => {
    service = new RouterService({ drivers: [], config: new ConfigStore(undefined), scanWifi: demoWifiScan, discoverLan: async () => [] });
    app = await buildApp({ service });
    for (const url of ['/api/status', '/api/does-not-exist']) {
      const res = await app.inject({ method: 'GET', url, headers });
      expect(res.headers['content-security-policy'], url).toContain("default-src 'self'");
      expect(res.headers['content-security-policy'], url).toContain("frame-ancestors 'none'");
      expect(res.headers['x-frame-options'], url).toBe('DENY');
      expect(res.headers['x-content-type-options'], url).toBe('nosniff');
      expect(res.headers['referrer-policy'], url).toBe('no-referrer');
    }
  });

  it('also covers the refusal for a foreign Host', async () => {
    service = new RouterService({ drivers: [], config: new ConfigStore(undefined), scanWifi: demoWifiScan, discoverLan: async () => [] });
    app = await buildApp({ service });
    const res = await app.inject({ method: 'GET', url: '/api/status', headers: { host: 'evil.example' } });
    expect(res.statusCode).toBe(403);
    expect(res.headers['x-frame-options']).toBe('DENY');
  });
});

describe('GET /api/router/raw/:name', () => {
  it('masks names, addresses and the router address, like the compatibility report', async () => {
    const a = await connected();
    const res = await a.inject({ method: 'GET', url: `/api/router/raw/${encodeURIComponent('get_clientlist()')}`, headers });
    expect(res.statusCode).toBe(200);
    const body = res.body.toLowerCase();
    for (const secret of ['homenet', 'iphone', 'macbook', 'desktop-home', 'pasha', '8c:85:90:3b:7e:19', '3b:7e:19']) expect(body, secret).not.toContain(secret);
    expect(body).not.toMatch(/192\.168\.50\.(1|20|21|30)\b/);
  });

  it('the service still returns the unmasked answer for the command line', async () => {
    await connected();
    const raw = JSON.stringify(await service!.raw('get_clientlist()'));
    expect(raw).toContain('Pasha iPhone');
  });
});
