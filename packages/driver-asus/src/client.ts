import { AuthError, httpRequest, RouterError, type HttpResult } from '@routerpilot/core';

export interface AsusClientOptions {
  host: string;
  username: string;
  password: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** Sign-in refused for a reason a new try cannot fix (captcha, too many wrong passwords). */
export class AsusLockedError extends RouterError {
  constructor(message: string) {
    super(message);
    this.name = 'AsusLockedError';
  }
}

/** The firmware ignores clients that do not look like its own tools. */
const USER_AGENT = 'asusrouter--DUTUtil-';

/**
 * AsusWRT web API. Sign-in is a form POST with base64("user:password") and
 * answers a token that travels as the `asus_token` cookie. Data is read by
 * "hooks": `appGet.cgi?hook=nvram_get(productid);get_clientlist()`.
 */
export class AsusClient {
  private token: string | undefined;

  constructor(private readonly options: AsusClientOptions) {}

  /** Reads several hooks in one request. The answer is one JSON object keyed by hook name. */
  async hooks(hooks: string[]): Promise<Record<string, unknown>> {
    const query = `hook=${encodeURIComponent(hooks.join(';'))}`;
    const res = await this.authorized('GET', `/appGet.cgi?${query}`);
    return this.json(res.text);
  }

  async nvram(names: string[]): Promise<Record<string, string>> {
    const out = await this.hooks(names.map((n) => `nvram_get(${n})`));
    const values: Record<string, string> = {};
    for (const name of names) {
      const v = out[name];
      values[name] = typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v);
    }
    return values;
  }

  /** Runs a service on the router, e.g. `{ rc_service: 'reboot' }`. */
  async apply(form: Record<string, string>): Promise<void> {
    await this.authorized('POST', '/applyapp.cgi', new URLSearchParams(form).toString());
  }

  async login(): Promise<void> {
    const auth = Buffer.from(`${this.options.username}:${this.options.password}`).toString('base64');
    const res = await httpRequest(`${this.options.host}/login.cgi`, {
      method: 'POST',
      headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded', Referer: `${this.options.host}/Main_Login.asp` },
      body: new URLSearchParams({ group_id: '', action_mode: '', action_script: '', action_wait: '5', current_page: 'Main_Login.asp', next_page: 'index.asp', login_authorization: auth }).toString(),
      timeoutMs: this.options.timeoutMs,
      fetch: this.options.fetch,
    });
    let body: { asus_token?: string; error_status?: string; remaining?: number; lock_time?: number } = {};
    try {
      body = JSON.parse(res.text);
    } catch {
      if (res.status === 404) throw new RouterError('This router has no AsusWRT web API (is this an ASUS router?)');
    }
    if (body.asus_token) {
      this.token = body.asus_token;
      return;
    }
    const code = String(body.error_status ?? '');
    if (code === '7' || code === '8') {
      throw new AsusLockedError(
        `The router refuses sign-in for now (code ${code}): too many wrong passwords or a captcha is required. Sign in once in the router's own web page, or wait${body.lock_time ? ` ${body.lock_time} s` : ''}`,
      );
    }
    if (code === '3' || code === '5' || code === '2' || code === '9' || res.status === 401) throw new AuthError();
    throw new RouterError(`The router did not give a sign-in token (HTTP ${res.status}${code ? `, code ${code}` : ''}). Is this an ASUS router?`);
  }

  logout(): Promise<void> {
    this.token = undefined;
    return Promise.resolve();
  }

  private async authorized(method: 'GET' | 'POST', path: string, body?: string, retried = false): Promise<HttpResult> {
    if (!this.token) await this.login();
    const res = await httpRequest(`${this.options.host}${path}`, {
      method,
      headers: {
        'User-Agent': USER_AGENT,
        Cookie: `asus_token=${this.token}`,
        Referer: `${this.options.host}/index.asp`,
        ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      body,
      timeoutMs: this.options.timeoutMs,
      fetch: this.options.fetch,
    });
    // A lost session is answered with the login page or a redirect to it, never with data.
    // (A data answer is JSON; only a reboot request may legitimately answer something else.)
    const lost = res.status === 401 || res.status === 302 || /Main_Login\.asp/.test(res.text.slice(0, 600)) || (method === 'GET' && /^\s*</.test(res.text));
    if (lost) {
      if (retried) throw new AuthError();
      this.token = undefined;
      return this.authorized(method, path, body, true);
    }
    if (res.status >= 400) throw new RouterError(`${method} ${path}: HTTP ${res.status}`, res.status);
    return res;
  }

  private json(text: string): Record<string, unknown> {
    try {
      const parsed = JSON.parse(text.trim() || '{}');
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      // Some firmwares add a trailing comma or comments after the object.
      const end = text.lastIndexOf('}');
      try {
        return JSON.parse(text.slice(text.indexOf('{'), end + 1).replace(/,\s*}/g, '}')) as Record<string, unknown>;
      } catch {
        throw new RouterError('The router did not answer with JSON (is this an ASUS router?)');
      }
    }
  }
}
