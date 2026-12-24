#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { startEmulator, tplinkArcher } from '@routerpilot/driver-tplink';
import { discoverLan, scanWifi } from '@routerpilot/scanner';
import { buildApp } from './app.js';
import { ConfigStore, defaultConfigPath } from './config.js';
import { Monitor, Recorder, DEFAULT_TARGETS } from './collector.js';
import { DEMO_ROUTERS, demoHosts, demoSeedDevices, demoWifiScan, fakeBrand, labelDemoDevices, seedDemoHistory, seedDevicesFrom, type DemoRouter } from './demo.js';
import { allDrivers } from './drivers.js';
import { HistoryStore } from './history.js';
import { RouterService } from './service.js';

const DEFAULT_PORT = 8787;
// The demo has its own port, so it can run next to the real panel without taking its address.
const DEMO_PORT = 8788;

const HELP = `RouterPilot — open source panel for your home Wi-Fi router

Usage:
  routerpilot [options]          start the panel and open it in the browser
  routerpilot raw <OBJECT>       print a raw router object (for driver debugging), e.g. raw LAN_WLAN

Options:
  --demo            run against a built-in emulated router with a made-up home (no router needed)
  --demo-router <x> which emulated router to show: tplink (default), asus, keenetic, mikrotik, openwrt
  --port <n>        port for the panel (default 8787; 8788 with --demo, so it never collides with the real panel)
  --host <addr>     address to listen on (default 127.0.0.1, only this computer)
  --config <file>   config file (default ~/.routerpilot/config.json)
  --no-open         do not open the browser
  --no-history      do not record device history and internet monitoring
  --history-interval <min>   how often to store the device list (default 5)
  --monitor-targets <a,b>    hosts used to check the internet (default 1.1.1.1,8.8.8.8,9.9.9.9)
  -h, --help        show this help
`;

const here = dirname(fileURLToPath(import.meta.url));

function findWebDir(): string | undefined {
  return [join(here, '../public'), join(here, '../../web/dist')].find((p) => existsSync(join(p, 'index.html')));
}

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  execFile(cmd, args, () => undefined);
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      demo: { type: 'boolean', default: false },
      'demo-router': { type: 'string', default: 'tplink' },
      port: { type: 'string' },
      host: { type: 'string', default: '127.0.0.1' },
      config: { type: 'string' },
      'no-open': { type: 'boolean', default: false },
      'no-history': { type: 'boolean', default: false },
      'history-interval': { type: 'string', default: '5' },
      'monitor-targets': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    process.stdout.write(HELP);
    return;
  }

  const config = new ConfigStore(values.demo ? undefined : (values.config ?? defaultConfigPath()));
  await config.load();

  // History lives next to the config; the demo keeps everything in memory.
  const configPath = values.config ?? defaultConfigPath();
  const history = values['no-history'] ? undefined : new HistoryStore(values.demo ? ':memory:' : join(dirname(configPath), 'history.db'));

  const service = new RouterService({
    history,
    drivers: allDrivers,
    config,
    scanWifi: values.demo ? demoWifiScan : () => scanWifi(),
    discoverLan,
  });

  let emulator: Awaited<ReturnType<typeof startEmulator>> | undefined;
  if (values.demo) {
    const brand = values['demo-router'] as DemoRouter;
    if (!DEMO_ROUTERS.includes(brand)) throw new Error(`--demo-router must be one of: ${DEMO_ROUTERS.join(', ')}`);
    if (brand === 'tplink') {
      emulator = await startEmulator({ password: 'admin', newDeviceAfterMs: 90_000, hosts: demoHosts() });
      service.attach(tplinkArcher, emulator.url, tplinkArcher.create({ host: emulator.url, password: 'admin' }), 'demo');
      await labelDemoDevices(service);
      if (history) seedDemoHistory(history, Date.now(), 7, 5 * 60_000, demoSeedDevices());
    } else {
      const fake = fakeBrand(brand);
      service.attach(fake.descriptor, fake.host, fake.driver, 'demo');
      if (history) seedDemoHistory(history, Date.now(), 7, 5 * 60_000, seedDevicesFrom(await fake.driver.getDevices()));
    }
  } else {
    await service.init();
  }

  if (positionals[0] === 'raw') {
    const name = positionals[1];
    if (!name) throw new Error('Usage: routerpilot raw <OBJECT>, e.g. routerpilot raw LAN_WLAN');
    console.log(JSON.stringify(await service.raw(name), null, 2));
    await service.shutdown();
    await emulator?.close();
    return;
  }

  let recorder: Recorder | undefined;
  let monitor: Monitor | undefined;
  if (history && positionals[0] !== 'raw') {
    const intervalMin = Math.max(1, Number(values['history-interval']) || 5);
    recorder = new Recorder(history, { intervalMs: (values.demo ? 1 : intervalMin) * 60_000, collect: () => service.snapshot() });
    service.onCollected = (data) => recorder?.offer(data);
    recorder.start();
    const targets = values['monitor-targets']?.split(',').map((s) => s.trim()).filter(Boolean) ?? DEFAULT_TARGETS;
    monitor = new Monitor(history, {
      targets,
      intervalMs: 60_000,
      // The demo must work offline: fake, but plausible, answers.
      ping: values.demo ? async (target) => ({ target, ok: true, ms: 15 + Math.round(Math.random() * 10) }) : undefined,
    });
    monitor.start();
  }

  const port = Number(values.port ?? (values.demo ? DEMO_PORT : DEFAULT_PORT));
  const listenHost = values.host!;
  const app = await buildApp({
    service,
    webDir: findWebDir(),
    allowedHosts: LOCAL_ONLY.has(listenHost) ? [] : [listenHost],
  });
  await app.listen({ port, host: listenHost });

  const url = `http://${LOCAL_ONLY.has(listenHost) ? 'localhost' : listenHost}:${port}`;
  console.log(`RouterPilot${values.demo ? ' (demo)' : ''} is running at ${url}`);
  if (!LOCAL_ONLY.has(listenHost)) {
    console.warn('Warning: the panel is reachable from your network and has no password. Anyone on your Wi-Fi can use it.');
  }
  if (!findWebDir()) console.warn('Web panel not built yet: run `pnpm build` first. The API works anyway.');
  if (!values['no-open']) openBrowser(url);

  let stopping = false;
  const stop = async (reason: string, code = 0) => {
    if (stopping) return;
    stopping = true;
    console.log(`Stopping (${reason}): logging out of the router...`);
    recorder?.stop();
    monitor?.stop();
    await service.shutdown(); // log out so the router web page is free again
    await app.close().catch(() => undefined);
    await emulator?.close();
    history?.close();
    process.exit(code);
  };
  // SIGHUP = terminal window closed. Fatal errors must free the router too.
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => void stop(sig));
  process.on('uncaughtException', (err) => {
    console.error('Fatal error:', err);
    void stop('uncaughtException', 1);
  });
  process.on('unhandledRejection', (err) => {
    console.error('Unhandled rejection:', err);
    void stop('unhandledRejection', 1);
  });
}

const LOCAL_ONLY = new Set(['127.0.0.1', 'localhost', '::1']);

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
