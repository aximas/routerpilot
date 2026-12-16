import { AuthError, httpRequest, RouterError } from '@routerpilot/core';

const NULL_SESSION = '00000000000000000000000000000000';

/** Status codes of ubus itself (not HTTP). */
const UBUS_STATUS: Record<number, string> = {
  1: 'invalid command',
  2: 'invalid argument',
  3: 'method not found',
  4: 'object not found',
  5: 'no data',
  6: 'permission denied',
  7: 'timeout',
  8: 'not supported',
  9: 'unknown error',
  10: 'connection failed',
};

export class UbusError extends RouterError {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message, status);
    this.name = 'UbusError';
  }
  /** The object, method or ACL entry is missing: normal on routers without some optional package. */
  get missing(): boolean {
    return this.status === 3 || this.status === 4 || this.status === 6 || this.status === 8;
  }
}

export interface UbusClientOptions {
  /** Base URL, e.g. http://192.168.1.1 */
  host: string;
  username: string;
  password: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** Minimal ubus JSON-RPC client: logs in on demand and again when the session expires. */
export class UbusClient {
  private session: string | undefined;
  private id = 0;

  constructor(private readonly options: UbusClientOptions) {}

  get loggedIn(): boolean {
    return this.session !== undefined;
  }

  async login(): Promise<void> {
    this.session = undefined;
    const result = await this.rpc(NULL_SESSION, 'session', 'login', { username: this.options.username, password: this.options.password });
    const [status, data] = result;
    // rpcd answers "permission denied" for a wrong login.
    if (status === 6) throw new AuthError();
    const token = (data as { ubus_rpc_session?: string } | undefined)?.ubus_rpc_session;
    if (status !== 0 || !token) throw new UbusError(`Login failed: ubus status ${status}`, status);
    this.session = token;
  }

  async logout(): Promise<void> {
    const session = this.session;
    this.session = undefined;
    if (!session) return;
    try {
      await this.rpc(session, 'session', 'destroy', {});
    } catch {
      // The session expires on its own.
    }
  }

  /** Calls `object method` and returns its data. Throws UbusError when ubus reports a non-zero status. */
  async call<T = Record<string, unknown>>(object: string, method: string, args: Record<string, unknown> = {}): Promise<T> {
    if (!this.session) await this.login();
    for (let attempt = 0; ; attempt++) {
      try {
        const [status, data] = await this.rpc(this.session!, object, method, args);
        if (status !== 0) {
          throw new UbusError(`${object} ${method}: ${UBUS_STATUS[status] ?? `status ${status}`}`, status);
        }
        return (data ?? {}) as T;
      } catch (err) {
        // "Access denied" from the HTTP layer means the session timed out: log in once more.
        if (err instanceof SessionExpired && attempt === 0) {
          await this.login();
          continue;
        }
        if (err instanceof SessionExpired) throw new RouterError('The router keeps rejecting the session');
        throw err;
      }
    }
  }

  private async rpc(session: string, object: string, method: string, args: Record<string, unknown>): Promise<[number, unknown]> {
    const res = await httpRequest(`${this.options.host}/ubus`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++this.id, method: 'call', params: [session, object, method, args] }),
      timeoutMs: this.options.timeoutMs,
      fetch: this.options.fetch,
    });
    if (res.status === 404) {
      throw new RouterError('This router has no /ubus endpoint: install uhttpd-mod-ubus (it ships with LuCI)', 404);
    }
    if (res.status !== 200) throw new RouterError(`Router answered HTTP ${res.status}`, res.status);

    let body: { result?: unknown; error?: { code?: number; message?: string } };
    try {
      body = JSON.parse(res.text) as typeof body;
    } catch {
      throw new RouterError('The router did not answer with JSON (is this an OpenWrt router?)');
    }
    if (body.error) {
      if (body.error.code === -32002 && session !== NULL_SESSION) throw new SessionExpired();
      throw new RouterError(`ubus error: ${body.error.message ?? body.error.code}`, body.error.code);
    }
    const result = body.result;
    if (!Array.isArray(result) || typeof result[0] !== 'number') throw new RouterError('Unexpected answer from ubus');
    return [result[0], result[1]];
  }
}

class SessionExpired extends Error {}
