import { createServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { CgiGdprClient, isFramingError, isRouterRefusal, RouterBusyError, TpLinkError } from '../src/client.js';
import { decodeChunkedLenient, tolerantFetch } from '../src/transport.js';

import type { Socket } from 'node:net';

let server: Server | undefined;
const sockets = new Set<Socket>();
afterEach(() => {
  // A hung connection would keep close() waiting forever.
  for (const s of sockets) s.destroy();
  sockets.clear();
  return new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
});

const track = (socket: Socket) => {
  sockets.add(socket);
  socket.once('close', () => sockets.delete(socket));
};

/** A raw TCP "router" that answers with exactly these bytes, whatever it is asked. */
async function rawServer(answer: string | Buffer): Promise<string> {
  server = createServer((socket) => {
    track(socket);
    socket.once('data', () => socket.end(answer));
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  return `http://127.0.0.1:${port}/cgi_gdpr`;
}

describe('decodeChunkedLenient', () => {
  const decode = (s: string) => decodeChunkedLenient(Buffer.from(s, 'latin1')).toString('latin1');

  it('decodes well-formed chunks', () => {
    expect(decode('5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n')).toBe('hello world');
  });

  it('ignores chunk extensions and extra blank lines', () => {
    expect(decode('5;ext=1\r\nhello\r\n\r\n1\r\n!\r\n0\r\n\r\n')).toBe('hello!');
  });

  it('keeps the rest when a size line is garbage instead of failing', () => {
    expect(decode('5\r\nhello\r\n\u0001zz\r\nrest')).toBe('hello\u0001zz\r\nrest');
  });

  it('tolerates a missing final chunk', () => {
    expect(decode('5\r\nhello\r\n')).toBe('hello');
  });
});

describe('tolerantFetch', () => {
  it('reads a normal answer with Content-Length and several Set-Cookie headers', async () => {
    const url = await rawServer('HTTP/1.1 200 OK\r\nContent-Length: 5\r\nSet-Cookie: a=1; Path=/\r\nSet-Cookie: b=2\r\n\r\nhelloEXTRA');
    const res = await tolerantFetch(url, { method: 'POST', body: 'x' });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('hello');
    expect(res.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2']);
  });

  it('reads a body without Content-Length until the server closes', async () => {
    const url = await rawServer('HTTP/1.0 200 OK\r\nContent-Type: text/javascript\r\n\r\nvar ee="010001";');
    expect(await (await tolerantFetch(url)).text()).toBe('var ee="010001";');
  });

  it('survives the malformed chunked answer that Node fetch rejects', async () => {
    const url = await rawServer('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n\u0001x\r\n0\r\n\r\n');
    // The strict parser really does refuse this one:
    await expect(fetch(url).then((r) => r.text())).rejects.toThrow();
    const res = await tolerantFetch(url);
    expect(res.status).toBe(200);
    expect((await res.text()).startsWith('hello')).toBe(true);
  });

  it('sends HTTP/1.0 so servers have no reason to chunk', async () => {
    let request = '';
    server = createServer((socket) => {
      track(socket);
      socket.once('data', (d) => {
        request = d.toString();
        socket.end('HTTP/1.0 200 OK\r\nContent-Length: 2\r\n\r\nok');
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    await tolerantFetch(`http://127.0.0.1:${port}/x?y=1`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'abc' });
    expect(request.startsWith('POST /x?y=1 HTTP/1.0\r\n')).toBe(true);
    expect(request).toMatch(/content-length: 3/i);
    expect(request.endsWith('\r\n\r\nabc')).toBe(true);
  });

  it('reports a refused connection like fetch does (TypeError with a cause)', async () => {
    const err = await tolerantFetch('http://127.0.0.1:1/').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TypeError);
    expect(((err as Error).cause as { code?: string }).code).toBe('ECONNREFUSED');
  });

  it('honours the timeout signal', async () => {
    server = createServer(track); // never answers
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    const err = await tolerantFetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(150) }).catch((e: unknown) => e);
    expect((err as Error).name).toBe('AbortError');
  });
});

describe('client fallback', () => {
  const BAD = 'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n\u0001x\r\n0\r\n\r\n';

  it('recognises undici framing errors', async () => {
    const url = await rawServer(BAD);
    const err = await fetch(url).then((r) => r.text()).catch((e: unknown) => e);
    expect(isFramingError(err)).toBe(true);
    expect(isFramingError(new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) }))).toBe(false);
  });

  it('switches to the tolerant client for a router with broken chunking instead of reporting it unreachable', async () => {
    const url = await rawServer(BAD);
    const client = new CgiGdprClient({ host: url.replace('/cgi_gdpr', ''), password: 'x', rsaMode: 'pkcs1' });
    const http = (client as unknown as { http: (p: string, i: { method: 'GET' }) => Promise<{ status: number; text: string }> }).http.bind(client);
    const res = await http('/cgi_gdpr', { method: 'GET' });
    expect(res.status).toBe(200);
    expect(res.text.startsWith('hello')).toBe(true);
  });

  it('treats HTTP 500 and error codes as "no such object", but not a busy or unreachable router', () => {
    expect(isRouterRefusal(new TpLinkError('Router answered HTTP 500 for STAT_ENTRY'))).toBe(true);
    expect(isRouterRefusal(new TpLinkError('Router returned error 9003', 9003))).toBe(true);
    expect(isRouterRefusal(new RouterBusyError('busy', 'Another administrator is logged in'))).toBe(false);
    expect(isRouterRefusal(new TpLinkError('Cannot reach the router at http://x: timed out'))).toBe(false);
    expect(isRouterRefusal(new Error('boom'))).toBe(false);
  });
});
