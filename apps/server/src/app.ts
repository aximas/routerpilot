import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import { AuthError, NotSupportedError, RouterError, RouterUnreachableError } from '@routerpilot/core';
import { RouterBusyError, TpLinkError } from '@routerpilot/driver-tplink';
import Fastify, { type FastifyInstance } from 'fastify';
import { NotConnectedError, ValidationError, type RouterService } from './service.js';

export interface AppOptions {
  service: RouterService;
  /** Folder with the built web panel. */
  webDir?: string;
  /** Extra Host header values to accept (when listening on a LAN address on purpose). */
  allowedHosts?: string[];
  logger?: boolean;
}

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

export async function buildApp(options: AppOptions): Promise<FastifyInstance> {
  const { service } = options;
  const app = Fastify({ logger: options.logger ?? false });
  const allowedHosts = new Set([...LOCAL_HOSTS, ...(options.allowedHosts ?? [])]);

  // This server can reboot your router, so other websites must not be able to call it:
  //  - DNS rebinding: a page on evil.com that resolves to 127.0.0.1 still sends Host: evil.com.
  //  - CSRF: a custom header forces a CORS preflight, which we never approve.
  app.addHook('onRequest', async (req, reply) => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (!allowedHosts.has(host)) {
      return reply.code(403).send({ error: 'forbidden-host', message: `Host ${host} is not allowed` });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-routerpilot'] !== '1') {
      return reply.code(403).send({ error: 'missing-header', message: 'Requests must come from the RouterPilot panel' });
    }
  });

  // The panel loads nothing from other sites, so the page may not either (and may not be framed).
  app.addHook('onSend', async (_req, reply) => {
    reply.header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    reply.header('X-Frame-Options', 'DENY');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cross-Origin-Resource-Policy', 'same-origin');
  });

  // Everything that fails is printed to the server console: where (request) and what (error + cause).
  const report = (req: { method: string; url: string }, err: unknown, status: number): void => {
    const e = err instanceof Error ? err : new Error(String(err));
    const code = (e as { code?: unknown }).code;
    const cause = (e as { cause?: unknown }).cause;
    const time = new Date().toISOString().slice(11, 19);
    console.error(
      `[${time}] ${req.method} ${req.url} -> ${status} ${e.constructor.name}${code !== undefined ? ` code=${String(code)}` : ''}: ${e.message}` +
        (cause ? `\n    cause: ${cause instanceof Error ? cause.message : String(cause)}` : ''),
    );
    if (status >= 500 && !(e instanceof TpLinkError) && e.stack) console.error(e.stack);
  };

  app.setErrorHandler((err, req, reply) => {
    const send = (status: number, body: Record<string, unknown>, releaseSession = false) => {
      report(req, err, status);
      const sent = reply.code(status).send(body);
      // The router answered with an error, so the admin session we opened is probably still held:
      // let it go now, otherwise the router stays "busy" for the owner until it times out on its own.
      if (releaseSession) {
        void service.releaseSessions().then(
          () => console.error('[router] logged out after the error above, the admin session is free'),
          (e: unknown) => console.warn(`[router] could not log out after an error: ${e instanceof Error ? e.message : String(e)}`),
        );
      }
      return sent;
    };
    if (err instanceof AuthError) return send(401, { error: 'auth', message: err.message });
    if (err instanceof NotConnectedError) return send(409, { error: 'not-connected', message: err.message });
    if (err instanceof NotSupportedError) return send(501, { error: 'not-supported', message: err.message });
    if (err instanceof ValidationError) return send(400, { error: 'validation', message: err.message });
    // Drivers other than TP-Link share one error vocabulary (core/http.ts).
    if (err instanceof RouterUnreachableError) return send(502, { error: 'unreachable', message: err.message });
    if (err instanceof RouterError) return send(502, { error: 'router', code: err.code, message: err.message }, true);
    if (err instanceof RouterBusyError) {
      return send(503, { error: err.reason, message: err.message, retryAfterS: err.retryAfterS });
    }
    if (err instanceof TpLinkError) {
      const unreachable = err.message.startsWith('Cannot reach');
      return send(502, { error: unreachable ? 'unreachable' : 'router', code: err.code, message: err.message }, !unreachable);
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return send(status, { error: 'request', message: (err as Error).message });
    return send(500, { error: 'internal', message: (err as Error).message });
  });

  app.get('/api/status', async () => service.status());
  app.get('/api/drivers', async () => service.drivers());

  app.post<{ Body: { driverId: string; host: string; username?: string; password: string; remember?: boolean } }>(
    '/api/router/connect',
    async (req) => {
      const b = req.body ?? ({} as never);
      const info = await service.connect({ ...b, remember: b.remember ?? false });
      return { info, status: service.status() };
    },
  );
  app.post<{ Body: { forget?: boolean } }>('/api/router/disconnect', async (req) => {
    await service.disconnect(req.body?.forget ?? false);
    return service.status();
  });
  app.post('/api/router/release', async () => {
    await service.releaseSessions();
    return { ok: true };
  });
  // POST: it makes the router answer a dozen requests, so a page in another tab must not trigger it by a plain link.
  app.post('/api/router/report', async () => ({ text: await service.compatibilityReport() }));
  app.get('/api/router/overview', async () => service.overview());
  app.post('/api/router/reboot', async () => {
    await service.reboot();
    return { ok: true };
  });
  // Raw answers hold network passwords and serial numbers, so over HTTP they are masked like the report.
  // The unmasked answer is only available from the command line: `routerpilot raw <OBJECT>`.
  app.get<{ Params: { name: string } }>('/api/router/raw/:name', async (req) => service.rawRedacted(req.params.name));

  app.get('/api/devices', async () => service.devices());
  app.patch<{ Params: { mac: string }; Body: { name?: string; trusted?: boolean; icon?: string | null; group?: string | null } }>('/api/devices/:mac', async (req) => {
    await service.updateDevice(req.params.mac, req.body ?? {});
    return { ok: true };
  });
  app.post('/api/devices/trust-all', async () => {
    await service.trustAll();
    return { ok: true };
  });

  const hoursOf = (raw: string | undefined) => {
    const n = Number(raw ?? 24);
    return Number.isFinite(n) ? Math.min(720, Math.max(1, Math.round(n))) : 24;
  };
  app.get<{ Querystring: { hours?: string } }>('/api/history/devices', async (req) => service.historyOverview(hoursOf(req.query.hours)));
  app.get<{ Params: { mac: string }; Querystring: { hours?: string } }>('/api/history/devices/:mac', async (req) =>
    service.deviceHistory(req.params.mac, hoursOf(req.query.hours)),
  );
  app.get<{ Querystring: { hours?: string } }>('/api/monitoring', async (req) => service.monitoring(hoursOf(req.query.hours)));

  app.get('/api/radios', async () => service.radios());
  app.post<{ Params: { id: string }; Body: { channel: number | 'auto' } }>('/api/radios/:id/channel', async (req) => {
    await service.setChannel(req.params.id, req.body?.channel);
    return { ok: true };
  });
  app.post<{ Params: { id: string }; Body: { enabled: boolean } }>('/api/radios/:id/enabled', async (req) => {
    await service.setRadioEnabled(req.params.id, !!req.body?.enabled);
    return { ok: true };
  });

  app.get<{ Querystring: { refresh?: string } }>('/api/wifi/analysis', async (req) => service.wifiAnalysis(req.query.refresh === '1'));

  if (options.webDir && existsSync(options.webDir)) {
    await app.register(fastifyStatic, { root: options.webDir });
    // Single page app: unknown non-API paths serve index.html.
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not-found' });
      return reply.sendFile('index.html');
    });
  }

  return app;
}
