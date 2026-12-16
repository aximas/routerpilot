/**
 * An in-process RouterOS 7 REST API for tests and demos: basic auth, string
 * values, JSON errors, and menus that are missing on some installs.
 */

export interface FakeMikroTikOptions {
  username?: string;
  password?: string;
  /** 'wifi' (RouterOS 7.13+ "wifi" package) or 'wireless' (legacy package). */
  stack?: 'wifi' | 'wireless';
  /** Menus that answer 404 "no such command", e.g. ['/ip/dhcp-client']. */
  without?: string[];
  /** Pretend this is RouterOS 6: no REST API at all. */
  noRest?: boolean;
}

export interface FakeMikroTik {
  fetch: typeof fetch;
  requests: string[];
  rebooted: () => boolean;
}

export function createFakeMikroTik(options: FakeMikroTikOptions = {}): FakeMikroTik {
  const user = options.username ?? 'admin';
  const password = options.password ?? 'secret';
  const stack = options.stack ?? 'wifi';
  const without = new Set(options.without ?? []);
  const requests: string[] = [];
  let rebooted = false;

  const wifi = [
    { '.id': '*1', name: 'wifi1', 'configuration.ssid': 'HomeNet', 'channel.band': '2ghz-ax', 'channel.frequency': '2437', 'channel.width': '20mhz', disabled: 'false', running: 'true' },
    { '.id': '*2', name: 'wifi2', 'configuration.ssid': 'HomeNet-5G', 'channel.band': '5ghz-ax', 'channel.frequency': '5180', 'channel.width': '20/40/80mhz', disabled: 'false', running: 'true' },
    { '.id': '*3', name: 'wifi-guest', 'configuration.ssid': 'HomeNet-Guest', 'channel.band': '2ghz-ax', disabled: 'false', running: 'true' },
  ];
  const legacy = [
    { '.id': '*1', name: 'wlan1', ssid: 'HomeNet', band: '2ghz-b/g/n', frequency: '2437', 'channel-width': '20mhz', disabled: 'false', running: 'true' },
    { '.id': '*2', name: 'wlan2', ssid: 'HomeNet-5G', band: '5ghz-a/n/ac', frequency: '5180', 'channel-width': '20/40/80mhz', disabled: 'true', running: 'false' },
  ];

  const registrations = (iface24: string, iface5: string) => [
    { '.id': '*A', interface: iface24, 'mac-address': '8C:85:90:3B:7E:19', signal: '-55', packets: '3400,1200', bytes: '4000000,90000' },
    { '.id': '*B', interface: iface5, 'mac-address': '50:8F:4C:21:9A:C4', signal: '-48', packets: '800,500', bytes: '100000,50000' },
    { '.id': '*C', interface: stack === 'wifi' ? 'wifi-guest' : iface24, 'mac-address': '12:34:56:78:9A:BC', signal: '-70', packets: '20,10' },
  ];

  const routes: Record<string, () => unknown> = {
    '/system/identity': () => ({ name: 'MikroTik' }),
    '/system/resource': () => ({ 'board-name': 'hAP ax2', version: '7.16 (stable)', platform: 'MikroTik', 'architecture-name': 'arm64' }),
    '/system/routerboard': () => ({ model: 'C52iG-5HaxD2HaxD', 'serial-number': 'ABC123' }),
    '/ip/route?dst-address=0.0.0.0/0': () => [
      { '.id': '*10', 'dst-address': '0.0.0.0/0', gateway: '10.0.0.1', distance: '1', active: 'true', dynamic: 'true' },
      { '.id': '*11', 'dst-address': '0.0.0.0/0', gateway: '10.9.9.1', distance: '10', active: 'false' },
    ],
    '/ip/dhcp-client': () => [{ '.id': '*20', interface: 'ether1', status: 'bound', address: '10.0.0.77/24', gateway: '10.0.0.1' }],
    '/interface/pppoe-client': () => [],
    '/interface/wifi': () => {
      if (stack !== 'wifi') throw new NoSuchMenu();
      return wifi;
    },
    '/interface/wireless': () => {
      if (stack !== 'wireless') throw new NoSuchMenu();
      return legacy;
    },
    '/interface/wifi/registration-table': () => {
      if (stack !== 'wifi') throw new NoSuchMenu();
      return registrations('wifi1', 'wifi2');
    },
    '/interface/wireless/registration-table': () => {
      if (stack !== 'wireless') throw new NoSuchMenu();
      return registrations('wlan1', 'wlan2');
    },
    '/ip/dhcp-server/lease': () => [
      { '.id': '*30', address: '192.168.88.101', 'mac-address': '8C:85:90:3B:7E:19', 'host-name': 'iPhone', status: 'bound', 'active-address': '192.168.88.101' },
      { '.id': '*31', address: '192.168.88.110', 'mac-address': '00:E0:4C:68:01:33', 'host-name': 'DESKTOP-HOME', status: 'bound' },
      { '.id': '*32', address: '192.168.88.150', 'mac-address': 'DE:AD:BE:EF:00:01', 'host-name': 'gone', status: 'waiting' },
    ],
    '/ip/arp': () => [
      { '.id': '*40', address: '192.168.88.101', 'mac-address': '8C:85:90:3B:7E:19', interface: 'bridge', status: 'reachable' },
      { '.id': '*41', address: '192.168.88.110', 'mac-address': '00:E0:4C:68:01:33', interface: 'bridge', status: 'stale' },
      { '.id': '*42', address: '192.168.88.99', 'mac-address': 'AA:BB:CC:DD:EE:FF', interface: 'bridge', status: 'failed' },
      { '.id': '*43', address: '10.0.0.1', 'mac-address': '02:11:22:33:44:55', interface: 'ether1', status: 'reachable' },
    ],
  };

  class NoSuchMenu extends Error {}

  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (options.noRest) return new Response('<html>WebFig</html>', { status: 404 });
    const auth = new Headers(init?.headers).get('Authorization');
    if (auth !== `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`) {
      return json(401, { error: 401, message: 'Unauthorized' });
    }
    const path = url.pathname.replace(/^\/rest/, '') + url.search;
    requests.push(`${init?.method ?? 'GET'} ${path}`);

    if (init?.method === 'POST' && path === '/system/reboot') {
      rebooted = true;
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }) });
    }
    const base = path.split('?')[0]!;
    if (without.has(base)) return json(404, { error: 404, message: 'Not Found', detail: `no such command or directory (${base})` });
    const handler = routes[path];
    if (!handler) return json(404, { error: 404, message: 'Not Found', detail: 'no such command or directory' });
    try {
      return json(200, handler());
    } catch (err) {
      if (err instanceof NoSuchMenu) return json(400, { error: 400, message: 'Bad Request', detail: 'no such command or directory (wifi)' });
      throw err;
    }
  }) as typeof fetch;

  return { fetch: fakeFetch, requests, rebooted: () => rebooted };
}
