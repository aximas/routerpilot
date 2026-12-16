import { AuthError, describeNetworkError } from '@routerpilot/core';
import { aesDecrypt, aesEncrypt, makeAesParam, md5Hex, rsaEncryptChunked, type RsaMode } from './crypto.js';
import { tolerantFetch } from './transport.js';
import { encodeActs, parseActResponse, TpErrors, type Act, type ActResponse } from './protocol.js';

export interface CgiGdprClientOptions {
  /** Base URL, e.g. http://192.168.0.1 */
  host: string;
  username?: string;
  password: string;
  rsaMode: RsaMode;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

export class TpLinkError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
    this.name = 'TpLinkError';
  }
}

/**
 * The router refuses a login for a reason that goes away by itself:
 *  - busy:   another administrator (a browser tab, the TP-Link app, a crashed run) holds the only session;
 *  - locked: too many wrong passwords, the router blocks logins for a while.
 */
export class RouterBusyError extends TpLinkError {
  constructor(
    readonly reason: 'busy' | 'locked',
    message: string,
    readonly retryAfterS?: number,
  ) {
    super(message);
    this.name = 'RouterBusyError';
  }
}

interface Session {
  nn: string;
  ee: string;
  seq: number;
  key: string;
  iv: string;
}

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0';
const RETRY_STATUSES = new Set([500, 406]);

/**
 * Low-level client for TP-Link routers whose web UI talks to /cgi_gdpr.
 * Knows nothing about Wi-Fi or devices: it only logs in and runs "acts".
 */
export class CgiGdprClient {
  private readonly host: string;
  private readonly username: string;
  private readonly password: string;
  private readonly rsaMode: RsaMode;
  private readonly timeoutMs: number;
  private fetchImpl: typeof fetch;
  /** Only the default transport may switch to the tolerant one; a custom fetch (tests) is left alone. */
  private canFallBack: boolean;
  private readonly cookies = new Map<string, string>();
  private session: Session | undefined;

  constructor(options: CgiGdprClientOptions) {
    this.host = options.host.replace(/\/+$/, '');
    if (!/^https?:\/\//.test(this.host)) this.host = `http://${this.host}`;
    this.username = options.username || 'admin';
    this.password = options.password;
    this.rsaMode = options.rsaMode;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.fetchImpl = options.fetch ?? fetch;
    this.canFallBack = options.fetch === undefined;
  }

  get loggedIn(): boolean {
    return this.session !== undefined;
  }

  async login(): Promise<void> {
    try {
      await this.loginOnce();
    } catch (err) {
      // The router tells why on its public login page, without logging in: use it to explain the failure.
      const state = await this.readLoginPageState().catch(() => undefined);
      if (state?.locked) {
        throw new RouterBusyError(
          'locked',
          `The router blocked logins after too many wrong passwords (about ${state.retryAfterS}s left)`,
          state.retryAfterS,
        );
      }
      if (state?.busy) {
        throw new RouterBusyError('busy', 'Another administrator is logged in to the router: it allows only one session at a time');
      }
      throw err;
    }
  }

  /** The login page is rendered by the router with variables such as forbidAdminLogin=1 when someone else is in. */
  private async readLoginPageState(): Promise<{ busy: boolean; locked: boolean; retryAfterS: number }> {
    const page = await this.http('/', { method: 'GET', accept: 'text/html,*/*' });
    const num = (name: string) => Number(new RegExp(`var ${name}\\s*=\\s*(\\d+)`).exec(page.text)?.[1] ?? 0);
    const attempts = num('authTimes');
    return {
      busy: num('forbidAdminLogin') === 1,
      locked: attempts >= 10,
      retryAfterS: Math.max(0, 7200 - num('forbidTime')),
    };
  }

  private async loginOnce(): Promise<void> {
    this.session = undefined;
    this.cookies.clear();

    // Some models (TL-WR841N) answer the login with HTTP 500 unless the page was opened first.
    await this.http('/', { method: 'GET', accept: 'text/html,*/*' });

    const parm = await this.http('/cgi/getParm', { method: 'POST' });
    const ee = /var ee="([0-9a-fA-F]+)"/.exec(parm.text)?.[1];
    const nn = /var nn="([0-9a-fA-F]+)"/.exec(parm.text)?.[1];
    const seqStr = /var seq="(\d+)"/.exec(parm.text)?.[1];
    if (!ee || !nn || !seqStr) {
      throw new TpLinkError('This does not look like a TP-Link router with the cgi_gdpr web UI (no RSA key at /cgi/getParm)');
    }
    const seq = Number(seqStr);
    const key = makeAesParam();
    const iv = makeAesParam();

    const plain = `8\r\n[/cgi/login#0,0,0,0,0,0#0,0,0,0,0,0]0,2\r\nusername=${this.username}\r\npassword=${this.password}\r\n`;
    const data = aesEncrypt(plain, key, iv);
    const sign = rsaEncryptChunked(`key=${key}&iv=${iv}&h=${this.hash()}&s=${seq + data.length}`, nn, ee, this.rsaMode);

    const res = await this.http('/cgi_gdpr', { method: 'POST', body: `sign=${sign}\r\ndata=${data}\r\n` });
    if (res.status !== 200) throw new TpLinkError(`Login failed: HTTP ${res.status}`);

    let answer: string;
    try {
      answer = aesDecrypt(res.text, key, iv);
    } catch {
      throw new TpLinkError('Login failed: the router answer could not be decrypted (wrong router model selected?)');
    }
    const ret = Number(/\$\.ret=(\d+)/.exec(answer)?.[1] ?? -1);
    if (ret === TpErrors.USER_PWD_NOT_CORRECT) throw new AuthError();
    if (ret === TpErrors.USER_BAD_REQUEST) {
      throw new AuthError('The router refused the login. Too many attempts? Wait a few minutes and try again.');
    }
    if (ret !== 0) throw new TpLinkError(`Login failed with router error ${ret}`, ret);

    // Opening the page once more finishes the server-side session setup.
    await this.http('/', { method: 'GET', accept: 'text/html,*/*' });
    this.session = { nn, ee, seq, key, iv };
  }

  /** Runs a batch of acts. Throws TpLinkError if the router reports an error. */
  async act(acts: Act[]): Promise<ActResponse> {
    const response = await this.actRaw(acts);
    if (response.error !== 0) {
      throw new TpLinkError(`Router returned error ${response.error} for ${acts.map((a) => a.oid).join(', ')}`, response.error);
    }
    return response;
  }

  /** Like act() but returns error codes instead of throwing. */
  async actRaw(acts: Act[]): Promise<ActResponse> {
    const session = this.session;
    if (!session) throw new TpLinkError('Not logged in');

    const data = aesEncrypt(encodeActs(acts), session.key, session.iv);
    const sign = rsaEncryptChunked(`h=${this.hash()}&s=${session.seq + data.length}`, session.nn, session.ee, this.rsaMode);
    const res = await this.http('/cgi_gdpr', { method: 'POST', body: `sign=${sign}\r\ndata=${data}\r\n` });

    if (res.status !== 200) {
      if (res.status === 403 || res.status === 401) this.session = undefined;
      throw new TpLinkError(`Router answered HTTP ${res.status} for ${acts.map((a) => a.oid).join(', ')}`);
    }
    if (!res.text.trim()) return { error: 0, results: new Map() };

    let text: string;
    try {
      text = aesDecrypt(res.text, session.key, session.iv);
    } catch {
      // The router drops our session silently (timeout, someone else logged in).
      this.session = undefined;
      throw new TpLinkError('Session expired');
    }
    return parseActResponse(text);
  }

  /**
   * Ends our admin session on the router. TP-Link allows only one at a time, so a
   * leftover session locks the owner out of the router's own web page: try twice.
   * Returns false if the router never confirmed the logout (it then expires on its own).
   */
  async logout(): Promise<boolean> {
    if (!this.session) return true;
    let done = false;
    try {
      for (let attempt = 0; attempt < 2 && !done; attempt++) {
        try {
          await this.actRaw([{ type: 8, oid: '/cgi/logout' }]);
          done = true;
        } catch (err) {
          // After a successful logout the router's answer cannot be decrypted any more: that is
          // "Session expired" and means the session is gone, which is what we wanted.
          if (!this.session) {
            done = true;
          } else {
            console.warn(`[router] logout attempt ${attempt + 1} failed: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }
    } finally {
      this.session = undefined;
      this.cookies.clear();
    }
    return done;
  }

  /** Forget the session without talking to the router (e.g. after a reboot). */
  dropSession(): void {
    this.session = undefined;
    this.cookies.clear();
  }

  private hash(): string {
    return md5Hex(`${this.username}${this.password}`);
  }

  private async http(
    path: string,
    init: { method: 'GET' | 'POST'; body?: string; accept?: string },
  ): Promise<{ status: number; text: string }> {
    const headers: Record<string, string> = {
      Accept: init.accept ?? '*/*',
      'User-Agent': USER_AGENT,
      Referer: `${this.host}/`,
    };
    if (init.method === 'POST') headers['Content-Type'] = 'text/plain';
    if (this.cookies.size) headers.Cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');

    let last: { status: number; text: string } | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      let res: Response;
      let text: string;
      try {
        res = await this.fetchImpl(`${this.host}${path}`, {
          method: init.method,
          headers,
          body: init.body,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        // Reading the body can fail too (the router drops the connection mid-answer: "terminated").
        text = await res.text();
      } catch (err) {
        // A router that frames its answer wrongly (bad chunk size) is not "unreachable": talk to it
        // with the forgiving client from now on and repeat this request once.
        if (this.canFallBack && isFramingError(err)) {
          console.warn(`[router] ${this.host} sends malformed HTTP (${describeNetworkError(err)}); switching to the tolerant client`);
          this.fetchImpl = tolerantFetch;
          this.canFallBack = false;
          attempt--;
          continue;
        }
        throw new TpLinkError(`Cannot reach the router at ${this.host}${path}: ${describeNetworkError(err)}`);
      }
      this.storeCookies(res);
      last = { status: res.status, text };
      if (!RETRY_STATUSES.has(res.status)) return last;
      await new Promise((r) => setTimeout(r, 300));
    }
    return last!;
  }

  private storeCookies(res: Response): void {
    for (const header of res.headers.getSetCookie?.() ?? []) {
      const [pair] = header.split(';');
      const eq = pair?.indexOf('=') ?? -1;
      if (pair && eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }
}

/** undici's complaints about a response that is not valid HTTP/1.1 (bad chunk size, bad header...). */
export function isFramingError(err: unknown): boolean {
  const cause = (err as { cause?: { code?: string; message?: string } } | undefined)?.cause;
  return (
    typeof cause?.code === 'string' && cause.code.startsWith('HPE_')
      ? true
      : /does not match the HTTP\/1\.1 protocol|chunk size/i.test(cause?.message ?? '')
  );
}

/**
 * True for answers that mean "this router does not have that object / feature"
 * (error code in the body, or an HTTP 500 without one), as opposed to a router
 * that is busy, unreachable or rejecting our login.
 */
export function isRouterRefusal(err: unknown): err is TpLinkError {
  return err instanceof TpLinkError && !(err instanceof RouterBusyError) && !err.message.startsWith('Cannot reach');
}
