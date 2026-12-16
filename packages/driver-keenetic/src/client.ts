import { createHash } from 'node:crypto';
import { AuthError, httpRequest, RouterError } from '@routerpilot/core';

export class RciError extends RouterError {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message, status);
    this.name = 'RciError';
  }
  /** The command does not exist on this firmware (older NDMS, component not installed). */
  get missing(): boolean {
    return this.status === 404;
  }
}

export interface RciClientOptions {
  host: string;
  username: string;
  password: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

const md5 = (s: string) => createHash('md5').update(s).digest('hex');
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Keenetic web API. Sign-in is a challenge: GET /auth answers 401 with a realm and a
 * challenge, and POST /auth takes sha256(challenge + md5(login:realm:password)).
 * The session is a cookie; data lives under /rci/ and mirrors the router's CLI.
 */
export class RciClient {
  private readonly cookies = new Map<string, string>();

  constructor(private readonly options: RciClientOptions) {}

  async get<T = unknown>(path: string): Promise<T> {
    return this.send<T>('GET', `/rci/${path.replace(/^\/+/, '')}`);
  }

  /** Runs a CLI-like command: `post({ system: { reboot: {} } })`. */
  async post<T = unknown>(body: object): Promise<T> {
    return this.send<T>('POST', '/rci/', body);
  }

  async login(): Promise<void> {
    this.cookies.clear();
    const probe = await this.request('GET', '/auth');
    if (probe.status === 200) return; // already signed in
    if (probe.status !== 401) throw new RciError(`GET /auth: HTTP ${probe.status} (is this a Keenetic router?)`, probe.status);
    const realm = probe.headers.get('x-ndm-realm');
    const challenge = probe.headers.get('x-ndm-challenge');
    if (!realm || !challenge) throw new RouterError('The router did not send a login challenge (is this a Keenetic router?)');

    const password = sha256(challenge + md5(`${this.options.username}:${realm}:${this.options.password}`));
    const res = await this.request('POST', '/auth', { login: this.options.username, password });
    if (res.status === 401 || res.status === 403) throw new AuthError();
    if (res.status !== 200) throw new RciError(`POST /auth: HTTP ${res.status}`, res.status);
  }

  async logout(): Promise<void> {
    this.cookies.clear();
  }

  private async send<T>(method: 'GET' | 'POST', path: string, body?: object, retried = false): Promise<T> {
    if (!this.cookies.size) await this.login();
    const res = await this.request(method, path, body);
    if (res.status === 401 && !retried) {
      // The session ran out (the router restarted, or it was idle for too long).
      this.cookies.clear();
      return this.send<T>(method, path, body, true);
    }
    if (res.status === 401) throw new AuthError();
    if (res.status < 200 || res.status >= 300) throw new RciError(`${method} ${path}: HTTP ${res.status}`, res.status);
    if (!res.text.trim()) return undefined as T;
    try {
      return JSON.parse(res.text) as T;
    } catch {
      throw new RouterError('The router did not answer with JSON (is this a Keenetic router?)');
    }
  }

  private async request(method: 'GET' | 'POST', path: string, body?: object) {
    const cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await httpRequest(`${this.options.host}${path}`, {
      method,
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      timeoutMs: this.options.timeoutMs,
      fetch: this.options.fetch,
    });
    for (const line of res.headers.getSetCookie?.() ?? []) {
      const [pair] = line.split(';');
      const eq = pair?.indexOf('=') ?? -1;
      if (pair && eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
    return res;
  }
}
