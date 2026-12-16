import { describe, expect, it } from 'vitest';
import { CgiGdprClient, RouterBusyError, TpLinkError } from '../src/client.js';

/** A router whose login page carries the given state and whose login API is broken (as when another admin is in). */
function fakeRouter(vars: string, loginBroken = true): typeof fetch {
  return (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.endsWith('/')) {
      return new Response(`<html><script>${vars.split('; ').map((v) => `var ${v};`).join(' ')}</script></html>`, { status: 200 });
    }
    if (loginBroken) throw new TypeError('terminated');
    return new Response('', { status: 200 });
  }) as typeof fetch;
}

const make = (fetchImpl: typeof fetch) =>
  new CgiGdprClient({ host: 'http://192.168.0.1', password: 'x', rsaMode: 'pkcs1', fetch: fetchImpl });

describe('login failures explained by the login page', () => {
  it('reports another administrator when forbidAdminLogin=1', async () => {
    const err = await make(fakeRouter('authTimes=0; forbidTime=0; forbidAdminLogin=1')).login().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RouterBusyError);
    expect((err as RouterBusyError).reason).toBe('busy');
  });

  it('reports a lockout with the remaining time after 10 wrong passwords', async () => {
    const err = await make(fakeRouter('authTimes=10; forbidTime=7000; forbidAdminLogin=0')).login().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RouterBusyError);
    expect((err as RouterBusyError).reason).toBe('locked');
    expect((err as RouterBusyError).retryAfterS).toBe(200);
  });

  it('keeps the original error when the page shows nothing special', async () => {
    const err = await make(fakeRouter('authTimes=0; forbidTime=0; forbidAdminLogin=0')).login().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TpLinkError);
    expect(err).not.toBeInstanceOf(RouterBusyError);
    expect((err as Error).message).toContain('terminated');
  });
});
