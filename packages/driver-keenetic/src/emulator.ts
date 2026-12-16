import { createHash } from 'node:crypto';

/**
 * An in-process Keenetic web API for tests and demos: the challenge sign-in
 * (realm + challenge, sha256 of md5), cookie sessions, and the /rci/ read commands.
 */

export interface FakeKeeneticOptions {
  username?: string;
  password?: string;
  /** Answer the hotspot list wrapped in { host: [...] } (older firmware) instead of a bare array. */
  wrapped?: boolean;
  /** Commands that answer 404, e.g. ['show/ip/hotspot']. */
  without?: string[];
  /** Expire the session after this many data requests, to exercise silent re-login. */
  expireAfter?: number;
}

export interface FakeKeenetic {
  fetch: typeof fetch;
  requests: string[];
  logins: () => number;
  rebooted: () => boolean;
}

const REALM = 'Keenetic Giga';
const md5 = (s: string) => createHash('md5').update(s).digest('hex');
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function createFakeKeenetic(options: FakeKeeneticOptions = {}): FakeKeenetic {
  const user = options.username ?? 'admin';
  const password = options.password ?? 'secret';
  const without = new Set(options.without ?? []);
  const requests: string[] = [];
  let rebooted = false;
  let logins = 0;
  let session: string | undefined;
  let served = 0;
  let challenge = 'c0ffee';

  const hosts = [
    { mac: '8C:85:90:3B:7E:19', ip: '192.168.1.101', name: 'iPhone', hostname: 'iPhone', active: true, ap: 'WifiMaster0/AccessPoint0', ssid: 'HomeNet', rxbytes: 5_000_000, txbytes: 900_000, registered: true },
    { mac: '50:8F:4C:21:9A:C4', ip: '192.168.1.102', name: 'MacBook', active: true, ap: 'WifiMaster1/AccessPoint0', ssid: 'HomeNet-5G', rxbytes: 80_000_000, txbytes: 4_000_000 },
    { mac: '00:E0:4C:68:01:33', ip: '192.168.1.50', name: 'DESKTOP-HOME', active: true, rxbytes: 900_000_000, txbytes: 30_000_000 },
    { mac: 'DE:AD:BE:EF:00:01', ip: '192.168.1.77', name: 'old-tablet', active: false, rxbytes: 1, txbytes: 1 },
  ];

  const interfaces = {
    GigabitEthernet1: { type: 'GigabitEthernet', state: 'up', link: 'up', connected: 'yes', defaultgw: true, global: true, address: '10.20.30.40', gateway: '10.20.30.1' },
    Bridge0: { type: 'Bridge', state: 'up', link: 'up', address: '192.168.1.1' },
    'WifiMaster0/AccessPoint0': { type: 'AccessPoint', state: 'up', link: 'up', ssid: 'HomeNet', channel: 6, 'interface-name': 'WifiMaster0/AccessPoint0' },
    'WifiMaster1/AccessPoint0': { type: 'AccessPoint', state: 'up', link: 'up', ssid: 'HomeNet-5G', channel: 36, band: '5' },
    'WifiMaster0/AccessPoint1': { type: 'AccessPoint', state: 'down', link: 'down', ssid: 'HomeNet-Guest', description: 'Guest WiFi' },
    WifiMaster0: { type: 'WifiMaster', state: 'up', channel: 6 },
  };

  const read: Record<string, () => unknown> = {
    'show/version': () => ({ model: 'Keenetic Giga (KN-1010)', title: '4.2.3', hw_id: 'KN-1010', release: '4.02.C.3.0-0' }),
    'show/ip/hotspot': () => (options.wrapped ? { host: hosts } : hosts),
    'show/interface': () => interfaces,
  };

  const json = (body: unknown, init: ResponseInit = {}) =>
    new Response(JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string>) } });

  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    const cookie = new Headers(init?.headers).get('cookie') ?? '';
    const authed = !!session && cookie.includes(`NDMS2_SESSION=${session}`);
    requests.push(`${method} ${url.pathname}`);

    if (url.pathname === '/auth') {
      if (method === 'GET') {
        if (authed) return json({});
        challenge = Math.random().toString(16).slice(2);
        const res = json({}, { status: 401 });
        res.headers.set('X-NDM-Realm', REALM);
        res.headers.set('X-NDM-Challenge', challenge);
        res.headers.append('set-cookie', 'NDMS2_PRE=1; path=/');
        return res;
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as { login?: string; password?: string };
      if (body.login !== user || body.password !== sha256(challenge + md5(`${user}:${REALM}:${password}`))) return json({}, { status: 401 });
      logins++;
      served = 0;
      session = Math.random().toString(16).slice(2);
      const res = json({});
      res.headers.append('set-cookie', `NDMS2_SESSION=${session}; path=/; HttpOnly`);
      return res;
    }

    if (!url.pathname.startsWith('/rci/')) return new Response('<html>Keenetic</html>', { status: 200 });
    if (!authed) return json({}, { status: 401 });
    if (options.expireAfter !== undefined && ++served > options.expireAfter) {
      session = undefined;
      return json({}, { status: 401 });
    }

    if (method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as { system?: { reboot?: unknown } };
      if (body.system?.reboot) rebooted = true;
      return json({ status: [{ status: 'message', code: '0', message: 'ok' }] });
    }
    const command = url.pathname.slice('/rci/'.length);
    const handler = read[command];
    if (!handler || without.has(command)) return json({}, { status: 404 });
    return json(handler());
  }) as typeof fetch;

  return { fetch: fakeFetch, requests, logins: () => logins, rebooted: () => rebooted };
}
