/**
 * An in-process Huawei EchoLife web UI for tests and demos: the login page with the model name,
 * the one-time token, base64 sign-in with a `Cookie=sid=` session, and two data pages.
 */

export interface FakeHuaweiOptions {
  username?: string;
  password?: string;
  /** Block sign-in after this many wrong passwords, as the real terminal does after 3. */
  lockAfter?: number;
  /** Forget the session after this many data requests, to exercise silent re-login. */
  expireAfter?: number;
  model?: string;
}

export interface FakeHuawei {
  fetch: typeof fetch;
  requests: string[];
  logins: () => number;
}

const LOGIN_PAGE = (model: string, token: string, state: { tries: number; left: number; fail: boolean }) =>
  `\uFEFF<html><head><script>function GetRandCnt() { return '${token}'; }\nvar FailStat ='${state.fail ? 1 : 0}';\nvar LoginTimes = '${state.tries}';\nvar ModeCheckTimes = '0';\nvar LockLeftTime = '${state.left}';\nvar ProductName = '${model}';\nvar errloginlockNum = '3';</script></head><body></body></html>`;

/** What the terminal answers for a data page without a session. */
const WAITING_PAGE = `<!DOCTYPE html><html><head><title>Waiting...</title><script type="text/javascript">var pageName = '/'; top.location.replace(pageName);</script></head><body></body></html>`;

const newToken = () => Array.from({ length: 32 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');

export function createFakeHuawei(options: FakeHuaweiOptions = {}): FakeHuawei {
  const user = options.username ?? 'root';
  const password = options.password ?? 'secret';
  const model = options.model ?? 'EG8145V5';
  const requests: string[] = [];
  let logins = 0;
  let wrong = 0;
  let session: string | undefined;
  let served = 0;
  let nextToken: string | undefined;

  const dataPages: Record<string, string> = {
    '/html/bbsp/common/GetLanUserDevInfo.asp':
      'var UserDevinfo = new Array(' +
      'new USERDevice("InternetGatewayDevice.LANDevice.1.Hosts.Host.1","192.168.100.2","F0:18:98:4A:11:02","SSID5","DHCP","Online","WIFI","","Pasha-MacBook"),' +
      'new USERDevice("InternetGatewayDevice.LANDevice.1.Hosts.Host.2","192.168.100.3","8C:85:90:3B:7E:19","SSID1","DHCP","Online","WIFI","","iPhone"),' +
      'new USERDevice("InternetGatewayDevice.LANDevice.1.Hosts.Host.3","192.168.100.4","00:E0:4C:68:01:33","LAN1","DHCP","Online","LAN","","DESKTOP-HOME"),' +
      'new USERDevice("InternetGatewayDevice.LANDevice.1.Hosts.Host.4","192.168.100.5","DE:AD:BE:EF:00:01","SSID1","DHCP","Offline","WIFI","","old-tablet"),' +
      'new USERDevice("InternetGatewayDevice.LANDevice.1.Hosts.Host.5","192.168.100.6","50:8F:4C:21:9A:C4","LAN2","Static","Online","LAN","","\\x50\\x72\\x69\\x6e\\x74\\x65\\x72"),' +
      'null);',
    '/html/ssmp/deviceinfo/deviceinfo.asp': `var stDeviceInfo = new stDeviceInfo("InternetGatewayDevice.DeviceInfo","2150084599AGM1113279","${model}","V5R020C10S115","");`,
  };

  const text = (body: string, init: ResponseInit = {}) => new Response(body, { status: 200, ...init });

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    requests.push(`${method} ${url.pathname}`);

    const locked = () => options.lockAfter !== undefined && wrong >= options.lockAfter;
    if (url.pathname === '/' || url.pathname === '/login.asp') {
      nextToken = newToken();
      return text(LOGIN_PAGE(model, nextToken, { tries: wrong, left: locked() ? 60 : 0, fail: locked() }));
    }
    if (url.pathname === '/asp/GetRandCount.asp') {
      nextToken = newToken();
      return text(`\uFEFF${nextToken}`);
    }
    if (url.pathname === '/login.cgi' && method === 'POST') {
      logins += 1;
      const form = new URLSearchParams(String(init?.body ?? ''));
      const good = form.get('UserName') === user && form.get('PassWord') === Buffer.from(password).toString('base64') && form.get('x.X_HW_Token') === nextToken;
      if (!locked() && good) {
        session = `${Math.random().toString(16).slice(2, 14)}abcd`;
        served = 0;
        return text('<html><script>location.replace("/index.asp")</script></html>', { headers: { 'Set-Cookie': `Cookie=sid=${session}:Language:english:id=1;path=/;` } });
      }
      wrong += 1;
      return text('<html><script>location.replace("/login.asp")</script></html>', { headers: { 'Set-Cookie': 'Cookie=body:Language:english:id=-1;path=/' } });
    }

    const page = dataPages[url.pathname];
    if (!page) return new Response('not found', { status: 404 });
    const cookie = headers.get('cookie') ?? '';
    served += 1;
    if (options.expireAfter !== undefined && served > options.expireAfter) session = undefined;
    if (!session || !cookie.includes(`sid=${session}`)) return text(WAITING_PAGE);
    return text(`\uFEFF${page}`);
  }) as typeof fetch;

  return { fetch: fetchImpl, requests, logins: () => logins };
}
