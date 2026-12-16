import { AuthError, httpRequest, RouterError } from '@routerpilot/core';

export class RestError extends RouterError {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message, status);
    this.name = 'RestError';
  }
  /** The menu does not exist on this RouterOS (package not installed, older version). */
  get missing(): boolean {
    return this.status === 404 || this.status === 400;
  }
}

export interface RestClientOptions {
  host: string;
  username: string;
  password: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** RouterOS REST ("/rest/...") with HTTP basic auth. Values come back as strings, even numbers and booleans. */
export class RestClient {
  private readonly auth: string;

  constructor(private readonly options: RestClientOptions) {
    this.auth = `Basic ${Buffer.from(`${options.username}:${options.password}`).toString('base64')}`;
  }

  async get<T = Array<Record<string, string>>>(path: string): Promise<T> {
    return this.send<T>('GET', path);
  }

  async post<T = unknown>(path: string, body: object = {}): Promise<T> {
    return this.send<T>('POST', path, body);
  }

  private async send<T>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
    const res = await httpRequest(`${this.options.host}/rest${path}`, {
      method,
      headers: { Authorization: this.auth, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      timeoutMs: this.options.timeoutMs,
      fetch: this.options.fetch,
    });
    if (res.status === 401) throw new AuthError();
    if (res.status < 200 || res.status >= 300) {
      let detail = '';
      try {
        const e = JSON.parse(res.text) as { message?: string; detail?: string };
        detail = [e.message, e.detail].filter(Boolean).join(': ');
      } catch {
        // Not JSON: an old RouterOS (before 7.1) answers the web page here.
      }
      if (res.status === 404 && !detail) {
        throw new RestError('This router has no REST API: RouterOS 7.1 or newer with the "www" or "www-ssl" service enabled is required', res.status);
      }
      throw new RestError(`${method} ${path}: HTTP ${res.status}${detail ? ` (${detail})` : ''}`, res.status);
    }
    if (!res.text.trim()) return undefined as T;
    try {
      return JSON.parse(res.text) as T;
    } catch {
      throw new RouterError('The router did not answer with JSON (is this RouterOS 7?)');
    }
  }
}
