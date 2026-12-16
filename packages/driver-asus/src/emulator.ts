/**
 * An in-process AsusWRT web API for tests and demos: form sign-in with
 * base64("user:password"), token cookie, error codes, and the appGet.cgi hooks.
 */

export interface FakeAsusOptions {
  username?: string;
  password?: string;
  /** Answer sign-in with the "captcha required" code, as after many wrong passwords. */
  captcha?: boolean;
  /** Forget the token after this many data requests, to exercise silent re-login. */
  expireAfter?: number;
  /** Do not accept clients that do not send the ASUS user agent. Default true. */
  requireUserAgent?: boolean;
}

export interface FakeAsus {
  fetch: typeof fetch;
  requests: string[];
  logins: () => number;
  rebooted: () => boolean;
}

export function createFakeAsus(options: FakeAsusOptions = {}): FakeAsus {
  const user = options.username ?? 'admin';
  const password = options.password ?? 'secret';
  const requireUa = options.requireUserAgent ?? true;
  const requests: string[] = [];
  let rebooted = false;
  let logins = 0;
  let token: string | undefined;
  let served = 0;

  const client = (mac: string, o: Record<string, string>) => ({ type: '0', mac, isOnline: '1', isGateway: '0', ...o });
  const clients: Record<string, unknown> = {
    '50:C7:BF:8A:2C:01': client('50:C7:BF:8A:2C:01', { name: 'RT-AX88U', ip: '192.168.50.1', isGateway: '1', isWL: '0' }),
    '8C:85:90:3B:7E:19': client('8C:85:90:3B:7E:19', { name: 'iPhone', nickName: 'Pasha iPhone', ip: '192.168.50.20', isWL: '1', ssid: 'HomeNet', rssi: '-55' }),
    '50:8F:4C:21:9A:C4': client('50:8F:4C:21:9A:C4', { name: 'MacBook', ip: '192.168.50.21', isWL: '2', ssid: 'HomeNet-5G' }),
    '00:E0:4C:68:01:33': client('00:E0:4C:68:01:33', { name: 'DESKTOP-HOME', ip: '192.168.50.30', isWL: '0' }),
    'DE:AD:BE:EF:00:01': client('DE:AD:BE:EF:00:01', { name: 'old-tablet', ip: '192.168.50.77', isWL: '1', isOnline: '0' }),
    maclist: ['8C:85:90:3B:7E:19'],
    ClientAPILevel: '2',
  };

  const nvram: Record<string, string> = {
    productid: 'RT-AX88U',
    firmver: '3.0.0.4',
    buildno: '388',
    extendno: '24198',
    wan0_state_t: '2',
    wan0_ipaddr: '95.214.10.7',
    wan0_gateway: '95.214.10.1',
    wan0_proto: 'dhcp',
    wl0_ssid: 'HomeNet',
    wl0_radio: '1',
    wl0_chanspec: '6',
    wl0_nband: '2',
    wl1_ssid: 'HomeNet-5G',
    wl1_radio: '1',
    wl1_chanspec: '36/80',
    wl1_nband: '1',
    'wl0.1_ssid': 'HomeNet-Guest',
    'wl0.1_bss_enabled': '1',
    'wl0.2_ssid': '',
    'wl2_ssid': '',
  };

  const hook = (h: string): [string, unknown] => {
    const m = /^([a-z_0-9]+)\(([^)]*)\)$/i.exec(h.trim());
    if (!m) return [h, ''];
    if (m[1] === 'nvram_get') return [m[2]!, nvram[m[2]!] ?? ''];
    if (m[1] === 'get_clientlist') return ['get_clientlist', clients];
    return [m[1]!, ''];
  };

  const json = (body: unknown, init: ResponseInit = {}) =>
    new Response(JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json' } });

  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    requests.push(`${method} ${url.pathname}`);

    if (requireUa && !headers.get('user-agent')?.startsWith('asusrouter')) return new Response('<html>Forbidden</html>', { status: 200 });

    if (url.pathname === '/login.cgi') {
      if (options.captcha) return json({ error_status: '7' });
      const form = new URLSearchParams(String(init?.body ?? ''));
      const [login, ...rest] = Buffer.from(form.get('login_authorization') ?? '', 'base64').toString().split(':');
      if (login !== user || rest.join(':') !== password) return json({ error_status: '3', remaining: 4 });
      logins++;
      served = 0;
      token = Math.random().toString(16).slice(2);
      return json({ asus_token: token });
    }

    const authed = !!token && (headers.get('cookie') ?? '').includes(`asus_token=${token}`);
    const loginPage = () => new Response('<html><script>location.href="/Main_Login.asp"</script></html>', { status: 200 });
    if (!authed) return loginPage();
    if (options.expireAfter !== undefined && ++served > options.expireAfter) {
      token = undefined;
      return loginPage();
    }

    if (url.pathname === '/appGet.cgi') {
      const out: Record<string, unknown> = {};
      for (const h of (url.searchParams.get('hook') ?? '').split(';').filter(Boolean)) {
        const [k, v] = hook(h);
        out[k] = v;
      }
      return json(out);
    }
    if (url.pathname === '/applyapp.cgi') {
      if (new URLSearchParams(String(init?.body ?? '')).get('rc_service') === 'reboot') rebooted = true;
      return json({ modify: '1' });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;

  return { fetch: fakeFetch, requests, logins: () => logins, rebooted: () => rebooted };
}
