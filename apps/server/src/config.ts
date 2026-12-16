import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export interface SavedRouter {
  driverId: string;
  host: string;
  username?: string;
  /** Only stored when the user ticks "remember password". The file is readable by the owner only. */
  password?: string;
}

export interface KnownDevice {
  /** Name the owner gave the device, e.g. "Папин телефон". */
  name?: string;
  firstSeen: string;
  lastSeen: string;
  /** False until the owner confirms the device is theirs. */
  trusted: boolean;
  /** Kind of device chosen by the owner (see icons.ts); otherwise the panel guesses. */
  icon?: string;
  /** Free-form group, e.g. "Умный дом" or "Дети". */
  group?: string;
}

export interface Config {
  router?: SavedRouter;
  knownDevices: Record<string, KnownDevice>;
}

export const defaultConfigPath = () => join(homedir(), '.routerpilot', 'config.json');

export class ConfigStore {
  private data: Config = { knownDevices: {} };
  private writing: Promise<void> = Promise.resolve();

  constructor(
    private readonly path: string | undefined,
  ) {}

  async load(): Promise<Config> {
    if (!this.path) return this.data;
    try {
      const parsed = JSON.parse(await readFile(this.path, 'utf8')) as Partial<Config>;
      this.data = { knownDevices: {}, ...parsed };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    return this.data;
  }

  get(): Config {
    return this.data;
  }

  async update(fn: (config: Config) => void): Promise<void> {
    fn(this.data);
    if (!this.path) return;
    const path = this.path;
    const json = `${JSON.stringify(this.data, null, 2)}\n`;
    // Serialize writes and replace the file atomically so a crash never leaves half a config.
    this.writing = this.writing.then(async () => {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      const tmp = `${path}.tmp`;
      await writeFile(tmp, json, { mode: 0o600 });
      await rename(tmp, path);
      await chmod(path, 0o600).catch(() => undefined);
    });
    await this.writing;
  }
}
