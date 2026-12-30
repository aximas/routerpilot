/**
 * Plumbing shared by drivers that talk HTTP: one error vocabulary, so the
 * server and the panel can explain a failure the same way for every router.
 */

/** The router answered, but not the way the driver expected. */
export class RouterError extends Error {
  constructor(
    message: string,
    readonly code?: number | string,
  ) {
    super(message);
    this.name = 'RouterError';
  }
}

/** The router could not be reached at all (wrong address, cable, Wi-Fi, timeout). */
export class RouterUnreachableError extends RouterError {
  constructor(message: string) {
    super(message);
    this.name = 'RouterUnreachableError';
  }
}

/** "fetch failed" / "terminated" say nothing on their own: append the underlying cause (ECONNRESET, timeout...). */
export function describeNetworkError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return 'timed out';
  const cause = (err as { cause?: unknown }).cause;
  const detail = cause instanceof Error ? `${(cause as { code?: string }).code ?? ''} ${cause.message}`.trim() : '';
  return detail && detail !== err.message ? `${err.message} (${detail})` : err.message;
}

export interface HttpResult {
  status: number;
  text: string;
  headers: Headers;
}

export interface HttpOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
  /** `manual` keeps the redirect answer itself (some sign-ins set the cookie on it). Default: follow. */
  redirect?: 'follow' | 'manual';
}

/**
 * One HTTP exchange. Network failures (including a connection dropped while the
 * body is read) become a RouterUnreachableError that names the URL and the cause.
 */
export async function httpRequest(url: string, options: HttpOptions = {}): Promise<HttpResult> {
  const doFetch = options.fetch ?? fetch;
  try {
    const res = await doFetch(url, {
      method: options.method ?? 'GET',
      headers: options.headers,
      body: options.body,
      redirect: options.redirect,
      signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
    });
    return { status: res.status, text: await res.text(), headers: res.headers };
  } catch (err) {
    throw new RouterUnreachableError(`Cannot reach the router at ${url}: ${describeNetworkError(err)}`);
  }
}

/** "192.168.1.1", "http://192.168.1.1/" and "router.lan:8080" all become a base URL without a trailing slash. */
export function normalizeHost(host: string, defaultScheme: 'http' | 'https' = 'http'): string {
  const trimmed = host.trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(trimmed) ? trimmed : `${defaultScheme}://${trimmed}`;
}

/** "aa-bb-cc-dd-ee-ff", "AABB.CCDD.EEFF" and "AABBCCDDEEFF" all become aa:bb:cc:dd:ee:ff. Undefined if it is not a MAC. */
export function parseMac(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const hex = raw.toLowerCase().replace(/[^0-9a-f]/g, '');
  if (hex.length !== 12) return undefined;
  return hex.match(/../g)!.join(':');
}

export function toNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/** 2.4 GHz channel 1-14 / 5 GHz channel 36+ from a centre frequency in MHz. */
export function channelFromFrequency(mhz: number): number | undefined {
  if (mhz === 2484) return 14;
  if (mhz >= 2412 && mhz <= 2472) return Math.round((mhz - 2407) / 5);
  if (mhz >= 5160 && mhz <= 5885) return Math.round((mhz - 5000) / 5);
  return undefined;
}

export function bandFromFrequency(mhz: number): '2.4GHz' | '5GHz' | undefined {
  if (mhz >= 2400 && mhz < 2500) return '2.4GHz';
  if (mhz >= 5000 && mhz < 5900) return '5GHz';
  return undefined; // 6 GHz and others are not shown by the panel yet
}
