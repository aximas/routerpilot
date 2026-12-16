import type { DriverDescriptor, RouterDriver } from '@routerpilot/core';
import { Redactor } from './redact.js';

export interface ReportInput {
  descriptor: DriverDescriptor;
  driver: RouterDriver;
  host: string;
  username?: string;
  now?: Date;
}

const message = (err: unknown) => (err instanceof Error ? `${err.name}: ${err.message}` : String(err));

/**
 * A compatibility report: what this driver made of the router, plus the raw answers a maintainer
 * needs to fix it. Everything passes through the Redactor. Nothing is sent anywhere: the owner reads it,
 * then pastes it into an issue if they want to.
 */
export async function buildReport(input: ReportInput): Promise<string> {
  const { descriptor, driver } = input;
  const r = new Redactor({ secrets: [input.host.replace(/^https?:\/\//, ''), input.username ?? ''] });
  const has = (c: string) => (driver.capabilities as readonly string[]).includes(c);
  const out: string[] = [];

  out.push(`# RouterPilot compatibility report`);
  out.push('');
  out.push('Addresses, names, passwords and keys are replaced; read it once before sharing.');
  out.push('');
  out.push(`- Driver: \`${descriptor.id}\` (${descriptor.maturity ?? 'tested'})`);
  out.push(`- Capabilities: ${driver.capabilities.join(', ')}`);
  out.push(`- Node ${process.version}, ${process.platform} ${process.arch}`);
  out.push(`- Date: ${(input.now ?? new Date()).toISOString().slice(0, 10)}`);
  out.push('');
  out.push('## What the driver understood');
  out.push('');

  const check = async (title: string, run: () => Promise<string>) => {
    try {
      out.push(`- **${title}**: ${await run()}`);
    } catch (err) {
      out.push(`- **${title}**: FAILED, ${r.text(message(err))}`);
    }
  };

  if (has('info')) {
    await check('info', async () => `\`${JSON.stringify(r.value(await driver.getInfo()))}\``);
  }
  if (has('wan')) {
    await check('wan', async () => {
      const wan = await driver.getWan();
      return `connected=${wan.connected}, type=${wan.type ?? 'unknown'}, ip=${wan.ip ? 'yes' : 'no'}, gateway=${wan.gateway ? 'yes' : 'no'}`;
    });
  }
  if (has('devices')) {
    await check('devices', async () => {
      const devices = await driver.getDevices();
      const by = new Map<string, number>();
      for (const d of devices) by.set(d.connection, (by.get(d.connection) ?? 0) + 1);
      const have = (f: (d: (typeof devices)[number]) => unknown) => devices.filter((d) => f(d) !== undefined && f(d) !== '').length;
      return (
        `${devices.length} found (${[...by].map(([k, n]) => `${k}: ${n}`).join(', ') || 'none'}); ` +
        `with ip ${have((d) => d.ip)}, name ${have((d) => d.hostname)}, traffic total ${have((d) => d.totalBytes)}, speed ${have((d) => d.downRate ?? d.rate)}`
      );
    });
  }
  if (has('radios')) {
    await check('radios', async () => {
      const radios = await driver.getRadios();
      return `${radios.length} found: ${radios.map((x) => `${x.band} ch ${x.channel ?? 'auto'}${x.guest ? ' guest' : ''}${x.enabled ? '' : ' off'}`).join('; ') || 'none'}`;
    });
  }

  if (driver.raw && descriptor.diagnostics?.length) {
    out.push('');
    out.push('## Raw answers');
    for (const name of descriptor.diagnostics) {
      out.push('');
      out.push(`### \`${r.text(name)}\``);
      out.push('');
      try {
        out.push('```json', r.json(await driver.raw(name)), '```');
      } catch (err) {
        out.push('```', `FAILED: ${r.text(message(err))}`, '```');
      }
    }
  }
  return `${out.join('\n')}\n`;
}
