import { connect } from 'node:net';

/**
 * A forgiving HTTP client for TP-Link's embedded web server.
 *
 * Some firmwares (seen on Archer C55) send malformed chunked bodies: a bad
 * character in a chunk size. Node's fetch refuses such an answer with
 * "Invalid character in chunk size", while browsers shrug and show the page.
 * The client uses it only after a framing error from the normal fetch. It therefore
 *  - asks with HTTP/1.0, so a server has no reason to use chunked encoding at all, and
 *  - decodes a chunked answer leniently if one arrives anyway.
 * Only plain http is handled here; https falls back to the normal fetch.
 */
export const tolerantFetch: typeof fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  if (url.protocol !== 'http:') return fetch(input, init);

  const method = init?.method ?? 'GET';
  const body = init?.body === undefined || init.body === null ? undefined : Buffer.from(String(init.body));
  const headers = new Headers(init?.headers);
  headers.set('Host', url.host);
  headers.set('Connection', 'close');
  if (body) headers.set('Content-Length', String(body.length));

  let head = `${method} ${url.pathname}${url.search} HTTP/1.0\r\n`;
  headers.forEach((value, name) => {
    head += `${name}: ${value}\r\n`;
  });
  head += '\r\n';

  const raw = await exchange(url.hostname, Number(url.port || 80), Buffer.concat([Buffer.from(head), body ?? Buffer.alloc(0)]), init?.signal ?? undefined);
  return parseResponse(raw);
};

function exchange(host: string, port: number, request: Buffer, signal?: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const socket = connect({ host, port });
    const onAbort = () => {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      socket.destroy(err);
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });

    socket.once('connect', () => socket.write(request));
    socket.on('data', (chunk: Buffer) => chunks.push(chunk));
    // The server closes the connection when it is done (HTTP/1.0).
    socket.once('end', () => resolve(Buffer.concat(chunks)));
    socket.once('error', (err) => reject(err));
    socket.once('close', () => {
      signal?.removeEventListener('abort', onAbort);
      resolve(Buffer.concat(chunks));
    });
  }).catch((err: unknown) => {
    // Same shape as fetch: TypeError("fetch failed") with the real cause attached.
    if (err instanceof Error && err.name === 'AbortError') throw err;
    throw new TypeError('fetch failed', { cause: err });
  }) as Promise<Buffer>;
}

export function parseResponse(raw: Buffer): Response {
  const split = raw.indexOf('\r\n\r\n');
  if (split < 0) throw new TypeError('fetch failed', { cause: new Error('the router closed the connection before answering') });

  const [statusLine, ...headerLines] = raw.subarray(0, split).toString('latin1').split('\r\n');
  const status = Number(/^HTTP\/\d(?:\.\d)?\s+(\d{3})/.exec(statusLine ?? '')?.[1]);
  if (!Number.isInteger(status)) throw new TypeError('fetch failed', { cause: new Error(`bad status line: ${statusLine}`) });

  const headers = new Headers();
  for (const line of headerLines) {
    const colon = line.indexOf(':');
    if (colon > 0) headers.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
  }

  let body: Buffer = raw.subarray(split + 4);
  if (/chunked/i.test(headers.get('transfer-encoding') ?? '')) {
    body = decodeChunkedLenient(body);
  } else {
    // Without Content-Length the body simply runs until the server closes the connection.
    const declared = headers.get('content-length');
    const length = declared === null || declared.trim() === '' ? Number.NaN : Number(declared);
    if (Number.isInteger(length) && length >= 0 && length < body.length) body = body.subarray(0, length);
  }

  const noBody = status < 200 || status === 204 || status === 205 || status === 304;
  return new Response(noBody ? null : new Uint8Array(body), { status: Math.max(200, status), headers });
}

/**
 * Decodes "size CRLF data CRLF ... 0 CRLF" but survives garbage in the size line
 * (stray characters, missing CRLF, a wrong size): when a size cannot be trusted,
 * everything that is left is taken as data.
 */
export function decodeChunkedLenient(data: Buffer): Buffer {
  const parts: Buffer[] = [];
  let pos = 0;
  while (pos < data.length) {
    const lineEnd = data.indexOf('\r\n', pos);
    if (lineEnd < 0) {
      parts.push(data.subarray(pos));
      break;
    }
    const sizeText = data.subarray(pos, lineEnd).toString('latin1').split(';')[0]!.trim();
    if (sizeText === '') {
      // Blank line (extra CRLF between chunks): skip it.
      pos = lineEnd + 2;
      continue;
    }
    const size = /^[0-9a-fA-F]+$/.test(sizeText) ? Number.parseInt(sizeText, 16) : Number.NaN;
    if (Number.isNaN(size)) {
      // Not a size: this is not chunk framing any more, keep the rest as it is.
      parts.push(data.subarray(pos));
      break;
    }
    if (size === 0) break;
    const start = lineEnd + 2;
    parts.push(data.subarray(start, start + size));
    pos = start + size;
    if (data[pos] === 0x0d && data[pos + 1] === 0x0a) pos += 2;
  }
  return Buffer.concat(parts);
}
