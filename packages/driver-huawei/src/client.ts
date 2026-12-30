import { AuthError, httpRequest, RouterError, type HttpResult } from '@routerpilot/core';

export interface HuaweiClientOptions {
  host: string;
  username: string;
  password: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** The terminal refuses sign-in for a while after several wrong passwords. */
export class HuaweiLockedError extends RouterError {
  constructor(message: string) {
    super(message);
    this.name = 'HuaweiLockedError';
  }
}

const FORM = 'application/x-www-form-urlencoded';

/**
 * Huawei HG/EG ONT web UI (the "EchoLife" GPON terminals ISPs hand out).
 * Sign-in is a form POST to `/login.cgi` with base64(password) and a one-time token
 * from `/asp/GetRandCount.asp`; the answer sets a `Cookie=sid=...` session cookie.
 * Data pages are `.asp` files that carry their data as JavaScript, so the driver reads them as text.
 */
export class HuaweiClient {
  private cookie: string | undefined;

  constructor(private readonly options: HuaweiClientOptions) {}

  /** The login page needs no password; it names the model (`var ProductName = 'EG8145V5'`). */
  async productName(): Promise<string | undefined> {
    const res = await httpRequest(`${this.options.host}/`, { timeoutMs: this.options.timeoutMs, fetch: this.options.fetch });
    return /ProductName\s*=\s*'([^']*)'/.exec(res.text)?.[1] || undefined;
  }

  async login(): Promise<void> {
    // The browser signs in with the token written into the login page (`function GetRandCnt() { return '...'; }`).
    const loginPage = await httpRequest(`${this.options.host}/`, { timeoutMs: this.options.timeoutMs, fetch: this.options.fetch });
    let token = /GetRandCnt\(\)\s*\{\s*return\s*'([0-9a-f]{8,64})'/i.exec(loginPage.text)?.[1];
    if (!token) {
      const res = await httpRequest(`${this.options.host}/asp/GetRandCount.asp`, { method: 'POST', timeoutMs: this.options.timeoutMs, fetch: this.options.fetch });
      token = res.text.replace(/^\uFEFF/, '').trim();
    }
    if (!/^[0-9a-f]{8,64}$/i.test(token)) throw new RouterError('This is not a Huawei terminal: it gave no sign-in token');

    const res = await httpRequest(`${this.options.host}/login.cgi`, {
      method: 'POST',
      headers: { 'Content-Type': FORM, Cookie: 'Cookie=body:Language:english:id=-1;path=/', Referer: `${this.options.host}/` },
      body: new URLSearchParams({
        UserName: this.options.username,
        PassWord: Buffer.from(this.options.password, 'latin1').toString('base64'),
        Language: 'english',
        'x.X_HW_Token': token,
      }).toString(),
      redirect: 'manual',
      timeoutMs: this.options.timeoutMs,
      fetch: this.options.fetch,
    });
    const sid = sessionCookie(res);
    if (sid) {
      this.cookie = sid;
      return;
    }
    // The login page reports what went wrong in its own variables: wrong tries so far and the seconds left in a lock-out.
    const after = await httpRequest(`${this.options.host}/`, { timeoutMs: this.options.timeoutMs, fetch: this.options.fetch });
    const num = (name: string) => Number(new RegExp(`var\\s+${name}\\s*=\\s*'(\\d+)'`).exec(after.text)?.[1] ?? 0);
    const left = num('LockLeftTime');
    if (left > 0 || num('FailStat') === 1 || num('ModeCheckTimes') >= 3) {
      throw new HuaweiLockedError(`The terminal blocks sign-in after wrong passwords${left > 0 ? ` for another ${left} s` : ''}. Wait a minute and try again`);
    }
    throw new AuthError();
  }

  async logout(): Promise<void> {
    if (!this.cookie) return;
    this.cookie = undefined;
  }

  /** GET of a data page, signing in first and once again if the session was lost. */
  async page(path: string, retried = false): Promise<string> {
    if (!this.cookie) await this.login();
    const res = await httpRequest(`${this.options.host}${path}`, {
      headers: { Cookie: this.cookie!, Referer: `${this.options.host}/index.asp` },
      redirect: 'manual',
      timeoutMs: this.options.timeoutMs,
      fetch: this.options.fetch,
    });
    // A lost session answers a redirect or the login page itself, never data.
    // Without a session a data page is a small "Waiting..." page that sends the browser to the login page.
    const lost = res.status === 302 || res.status === 401 || /var\s+LoginTimes\b/.test(res.text.slice(0, 4000)) || (res.text.length < 2000 && /top\.location\.replace/.test(res.text));
    if (lost) {
      if (retried) throw new AuthError();
      this.cookie = undefined;
      return this.page(path, true);
    }
    if (res.status >= 400) throw new RouterError(`GET ${path}: HTTP ${res.status}`, res.status);
    return res.text.replace(/^\uFEFF/, '');
  }
}

/** `Set-Cookie: Cookie=sid=1a2b...:Language:english:id=1;path=/;` -> the cookie to send back. */
function sessionCookie(res: HttpResult): string | undefined {
  const all = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie') ?? ''];
  for (const line of all) {
    const m = /^(Cookie=sid=[0-9a-f]{4,}[^;]*)/i.exec(line.trim());
    if (m) return m[1];
  }
  return undefined;
}
