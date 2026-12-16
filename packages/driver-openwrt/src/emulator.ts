/**
 * An in-process OpenWrt "ubus over HTTP" for tests and demos. It speaks the same
 * JSON-RPC as uhttpd-mod-ubus: sessions, ubus status codes, objects that may be
 * missing. Pass `fetch` to OpenWrtDriver; no socket is opened.
 */

export interface FakeOpenWrtOptions {
  password?: string;
  /** Objects to pretend are not installed, e.g. ['luci-rpc'] or ['iwinfo']. */
  without?: string[];
  /** Seconds until sessions expire; 0 = never (the default). Tests use it to force a re-login. */
  sessionLifetimeCalls?: number;
}

export interface FakeOpenWrt {
  fetch: typeof fetch;
  /** Every "object method" called, in order. */
  calls: string[];
  rebooted: () => boolean;
  /** Forget all sessions, as rpcd does after the timeout. */
  expireSessions: () => void;
}

const NULL_SESSION = '00000000000000000000000000000000';

const ARP = `IP address       HW type     Flags       HW address            Mask     Device
192.168.1.101    0x1         0x2         8c:85:90:3b:7e:19     *        br-lan
192.168.1.102    0x1         0x2         50:8f:4c:21:9a:c4     *        br-lan
192.168.1.110    0x1         0x2         00:e0:4c:68:01:33     *        br-lan
192.168.1.120    0x1         0x0         aa:bb:cc:dd:ee:ff     *        br-lan
10.0.0.1         0x1         0x2         02:11:22:33:44:55     *        eth0.2
`;

const LEASES = `1796000000 8c:85:90:3b:7e:19 192.168.1.101 iPhone 01:8c:85:90:3b:7e:19
1796000000 50:8f:4c:21:9a:c4 192.168.1.102 Redmi-Note-12 *
1796000000 00:e0:4c:68:01:33 192.168.1.110 DESKTOP-HOME *
`;

export function createFakeOpenWrt(options: FakeOpenWrtOptions = {}): FakeOpenWrt {
  const password = options.password ?? 'secret';
  const missing = new Set(options.without ?? []);
  const sessions = new Set<string>();
  const calls: string[] = [];
  let rebooted = false;
  let counter = 0;

  const wireless = {
    radio0: {
      up: true,
      disabled: false,
      config: { channel: 'auto', band: '2g', htmode: 'HT20' },
      interfaces: [
        { section: 'default_radio0', ifname: 'phy0-ap0', config: { ssid: 'HomeNet', mode: 'ap', network: ['lan'] } },
        { section: 'guest_radio0', ifname: 'phy0-ap1', config: { ssid: 'HomeNet-Guest', mode: 'ap', network: ['guest'] } },
      ],
    },
    radio1: {
      up: true,
      disabled: false,
      config: { channel: 36, band: '5g', htmode: 'VHT80' },
      interfaces: [{ section: 'default_radio1', ifname: 'phy1-ap0', config: { ssid: 'HomeNet-5G', mode: 'ap', network: ['lan'] } }],
    },
  };

  const handlers: Record<string, (args: Record<string, unknown>) => unknown> = {
    'system.board': () => ({
      kernel: '6.6.73',
      hostname: 'OpenWrt',
      model: 'TP-Link Archer C7 v5',
      board_name: 'tplink,archer-c7-v5',
      release: { distribution: 'OpenWrt', version: '24.10.0', description: 'OpenWrt 24.10.0 r28427' },
    }),
    'system.reboot': () => {
      rebooted = true;
      return {};
    },
    'network.interface.dump': () => ({
      interface: [
        { interface: 'loopback', up: true, proto: 'static', l3_device: 'lo', 'ipv4-address': [{ address: '127.0.0.1', mask: 8 }], route: [] },
        { interface: 'lan', up: true, proto: 'static', l3_device: 'br-lan', 'ipv4-address': [{ address: '192.168.1.1', mask: 24 }], route: [] },
        {
          interface: 'wan',
          up: true,
          proto: 'dhcp',
          l3_device: 'eth0.2',
          'ipv4-address': [{ address: '10.0.0.77', mask: 24 }],
          route: [{ target: '0.0.0.0', mask: 0, nexthop: '10.0.0.1' }],
        },
      ],
    }),
    'network.wireless.status': () => wireless,
    'iwinfo.devices': () => ({ devices: ['phy0-ap0', 'phy0-ap1', 'phy1-ap0'] }),
    'iwinfo.info': (a) => {
      const five = a.device === 'phy1-ap0';
      return { ssid: five ? 'HomeNet-5G' : 'HomeNet', frequency: five ? 5180 : 2437, channel: five ? 36 : 6 };
    },
    'iwinfo.freqlist': (a) => ({
      results:
        a.device === 'phy1-ap0'
          ? [{ channel: 36, restricted: false }, { channel: 40, restricted: false }, { channel: 165, restricted: true }]
          : [{ channel: 1, restricted: false }, { channel: 6, restricted: false }, { channel: 13, restricted: false }, { channel: 14, restricted: true }],
    }),
    'iwinfo.assoclist': (a) => {
      if (a.device === 'phy0-ap0') {
        return { results: [{ mac: '8C:85:90:3B:7E:19', signal: -50, rx: { packets: 1200, bytes: 90_000 }, tx: { packets: 3400, bytes: 4_000_000 } }] };
      }
      if (a.device === 'phy0-ap1') return { results: [{ mac: '12:34:56:78:9a:bc', signal: -60, rx: { packets: 10 }, tx: { packets: 20 } }] };
      return { results: [{ mac: '50:8F:4C:21:9A:C4', signal: -45, rx: { packets: 500 }, tx: { packets: 800 } }] };
    },
    'luci-rpc.getDHCPLeases': () => ({
      dhcp_leases: [
        { expires: 3000, macaddr: '8c:85:90:3b:7e:19', ipaddr: '192.168.1.101', hostname: 'iPhone' },
        { expires: 3000, macaddr: '00:e0:4c:68:01:33', ipaddr: '192.168.1.110', hostname: 'DESKTOP-HOME' },
        { expires: 3000, macaddr: '50:8f:4c:21:9a:c4', ipaddr: '192.168.1.102', hostname: '*' },
      ],
    }),
    'file.read': (a) => {
      if (a.path === '/proc/net/arp') return { data: ARP };
      if (a.path === '/tmp/dhcp.leases') return { data: LEASES };
      throw new Missing();
    },
  };

  class Missing extends Error {}

  const answer = (id: unknown, result: unknown) => new Response(JSON.stringify({ jsonrpc: '2.0', id, result }), { status: 200 });

  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (!url.endsWith('/ubus')) return new Response('Not found', { status: 404 });
    const body = JSON.parse(String(init?.body)) as { id: unknown; params: [string, string, string, Record<string, unknown>] };
    const [session, object, method, args] = body.params;

    if (object === 'session' && method === 'login') {
      if (args.password !== password) return answer(body.id, [6]);
      const token = `session${++counter}`.padEnd(32, '0');
      sessions.add(token);
      return answer(body.id, [0, { ubus_rpc_session: token, timeout: 300, expires: 300 }]);
    }
    if (object === 'session' && method === 'destroy') {
      sessions.delete(session);
      return answer(body.id, [0]);
    }

    // Calls without a valid session: JSON-RPC "Access denied", exactly like uhttpd-mod-ubus.
    if (session === NULL_SESSION || !sessions.has(session)) {
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code: -32002, message: 'Access denied' } }), { status: 200 });
    }

    calls.push(`${object} ${method}`);
    if (missing.has(object)) return answer(body.id, [4]); // object not found
    const handler = handlers[`${object}.${method}`];
    if (!handler) return answer(body.id, [3]); // method not found
    try {
      return answer(body.id, [0, handler(args)]);
    } catch (err) {
      if (err instanceof Missing) return answer(body.id, [5]);
      throw err;
    }
  }) as typeof fetch;

  return {
    fetch: fakeFetch,
    calls,
    rebooted: () => rebooted,
    expireSessions: () => sessions.clear(),
  };
}
