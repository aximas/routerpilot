/**
 * A fake TP-Link Archer C50 that speaks the real cgi_gdpr protocol.
 *
 * Used for automated tests, for `routerpilot --demo`, and by contributors
 * who want to work on the UI without a router at hand. It implements the
 * crypto exactly like the router does, so a driver that works here gets past
 * login and encryption on the real device too.
 */
import { generateKeyPairSync, randomInt } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { aesDecrypt, aesEncrypt, md5Hex, modPow, type RsaMode } from './crypto.js';
import { ActType, TpErrors } from './protocol.js';

export interface EmulatorOptions {
  port?: number;
  username?: string;
  password?: string;
  rsaMode?: RsaMode;
  /** Adds a new unknown device after this many ms, to demo "new device" alerts. */
  newDeviceAfterMs?: number;
  /** Seconds the router says each Traffic Statistics window lasts (STAT_CFG interval). Default 10. */
  statsInterval?: number;
  /** Report Traffic Statistics entries with an empty macAddress, so drivers must match by IP. */
  statsWithoutMac?: boolean;
  /** Replaces the built-in six devices (the demo uses this for a fuller home). */
  hosts?: EmulatorHost[];
}

export interface RunningEmulator {
  url: string;
  close(): Promise<void>;
  /** Mutable router state, handy for assertions. */
  state: EmulatorState;
}

interface Radio {
  stack: string;
  attrs: Record<string, string>;
}

/** One device in the emulated router's host table. connType: 0 cable, 1 Wi-Fi 2.4 GHz, 3 Wi-Fi 5 GHz. */
export interface EmulatorHost {
  mac: string;
  ip: string;
  hostName: string;
  connType: number;
  totalRx: number;
  totalTx: number;
}

interface EmulatorState {
  radios: Radio[];
  guest: Record<string, boolean>;
  hosts: EmulatorHost[];
  rebootCount: number;
  wanName: string;
}

function initialState(): EmulatorState {
  const channels24 = '1,2,3,4,5,6,7,8,9,10,11,12,13';
  const channels5 = '36,40,44,48,52,56,60,64,149,153,157,161';
  return {
    radios: [
      {
        stack: '1,1,0,0,0,0',
        attrs: {
          enable: '1',
          name: 'wlan0',
          SSID: 'TP-Link_8A2C',
          X_TP_Band: '2.4GHz',
          channel: '6',
          autoChannelEnable: '0',
          possibleChannels: channels24,
          X_TP_Bandwidth: 'Auto',
          standard: 'bgn',
        },
      },
      {
        stack: '1,2,0,0,0,0',
        attrs: {
          enable: '1',
          name: 'wlan5',
          SSID: 'TP-Link_8A2C_5G',
          X_TP_Band: '5GHz',
          channel: '36',
          autoChannelEnable: '1',
          possibleChannels: channels5,
          X_TP_Bandwidth: 'Auto',
          standard: 'ac',
        },
      },
    ],
    guest: { '1': false, '2': false },
    hosts: [
      { mac: 'F0:18:98:4A:11:02', ip: '192.168.0.100', hostName: 'MacBook-Pro', connType: 3, totalRx: 8_200_000_000, totalTx: 610_000_000 },
      { mac: '8C:85:90:3B:7E:19', ip: '192.168.0.101', hostName: 'iPhone', connType: 3, totalRx: 2_100_000_000, totalTx: 300_000_000 },
      { mac: '50:8F:4C:21:9A:C4', ip: '192.168.0.102', hostName: 'Redmi-Note-12', connType: 1, totalRx: 950_000_000, totalTx: 120_000_000 },
      { mac: '00:E0:4C:68:01:33', ip: '192.168.0.103', hostName: 'DESKTOP-HOME', connType: 0, totalRx: 15_400_000_000, totalTx: 1_200_000_000 },
      { mac: 'A4:C1:38:5D:22:E7', ip: '192.168.0.104', hostName: '', connType: 1, totalRx: 12_000_000, totalTx: 4_000_000 },
      { mac: '9C:8E:CD:0F:4B:A1', ip: '192.168.0.105', hostName: 'android-tv', connType: 1, totalRx: 22_000_000_000, totalTx: 400_000_000 },
    ],
    rebootCount: 0,
    wanName: 'ipoe_0_0_d',
  };
}

const UNKNOWN_DEVICE: EmulatorHost = { mac: 'DE:AD:2B:77:10:5F', ip: '192.168.0.117', hostName: '', connType: 1, totalRx: 1_000_000, totalTx: 300_000 };

export async function startEmulator(options: EmulatorOptions = {}): Promise<RunningEmulator> {
  const username = options.username ?? 'admin';
  const password = options.password ?? 'admin';
  const rsaMode = options.rsaMode ?? 'pkcs1';
  const state = initialState();
  if (options.hosts) state.hosts = options.hosts.map((h) => ({ ...h }));

  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 512 });
  const jwk = privateKey.export({ format: 'jwk' });
  const b64ToBig = (v: string | undefined) => BigInt(`0x${Buffer.from(v ?? '', 'base64url').toString('hex')}`);
  const n = b64ToBig(jwk.n);
  const e = b64ToBig(jwk.e);
  const d = b64ToBig(jwk.d);
  const nHex = n.toString(16);
  const eHex = e.toString(16).padStart(6, '0');
  const blockHex = Math.ceil(nHex.length / 2) * 2;

  let seq = randomInt(100_000_000, 999_999_999);
  let session: { key: string; iv: string } | undefined;

  if (options.newDeviceAfterMs !== undefined) {
    setTimeout(() => state.hosts.push(UNKNOWN_DEVICE), options.newDeviceAfterMs).unref();
  }

  function rsaDecrypt(signHex: string): string {
    let out = '';
    for (let i = 0; i < signHex.length; i += blockHex) {
      const m = modPow(BigInt(`0x${signHex.slice(i, i + blockHex)}`), d, n);
      let bytes = Buffer.from(m.toString(16).padStart(blockHex, '0'), 'hex');
      if (rsaMode === 'pkcs1') {
        if (bytes[0] !== 0 || bytes[1] !== 2) throw new Error('bad PKCS#1 padding');
        bytes = bytes.subarray(bytes.indexOf(0, 2) + 1);
      } else {
        const end = bytes.indexOf(0);
        bytes = end >= 0 ? bytes.subarray(0, end) : bytes;
      }
      out += bytes.toString('utf8');
    }
    return out;
  }

  function verifySign(body: string): { params: URLSearchParams; data: string } {
    const sign = /sign=([0-9a-f]+)/.exec(body)?.[1];
    const data = /data=([^\r\n]+)/.exec(body)?.[1];
    if (!sign || !data) throw new Error('malformed body');
    const params = new URLSearchParams(rsaDecrypt(sign));
    if (params.get('h') !== md5Hex(`${username}${password}`) && params.get('key') === null) throw new Error('bad hash');
    if (Number(params.get('s')) !== seq + data.length) throw new Error('bad seq');
    return { params, data };
  }

  function handleActs(plain: string): string {
    const lines = plain.split('\r\n');
    const types = (lines.shift() ?? '').split('&').map(Number);
    const out: string[] = [];
    let error: number = TpErrors.OK;

    for (let index = 0; index < types.length; index++) {
      const header = /^\[([^#]+)#([^#]+)#([^\]]+)\](\d+),(\d+)$/.exec(lines.shift() ?? '');
      if (!header) {
        error = TpErrors.CGI_INVALID_ANSI;
        break;
      }
      const [, oid, stack, , , countStr] = header;
      const attrs = lines.splice(0, Number(countStr));
      const type = types[index];
      const emit = (objStack: string, values: Record<string, string | number>) => {
        out.push(`[${objStack}]${index}`);
        const wanted = attrs.length ? attrs : Object.keys(values);
        for (const k of wanted) if (k in values) out.push(`${k}=${values[k]}`);
      };

      switch (`${type}:${oid}`) {
        case `${ActType.GET}:IGD_DEV_INFO`:
          emit('0,0,0,0,0,0', {
            modelName: 'Archer C50',
            hardwareVersion: 'Archer C50 v4 00000004',
            softwareVersion: '0.9.1 0.2 v0093.0 Build 250117 Rel.34867n',
          });
          break;
        case `${ActType.GL}:LAN_WLAN`:
          for (const r of state.radios) emit(r.stack, r.attrs);
          break;
        case `${ActType.GET}:LAN_WLAN`: {
          const r = state.radios.find((x) => x.stack === stack);
          if (r) emit(r.stack, r.attrs);
          else error = TpErrors.CGI_INVALID_ANSI;
          break;
        }
        case `${ActType.SET}:LAN_WLAN`: {
          const r = state.radios.find((x) => x.stack === stack);
          if (!r) {
            error = TpErrors.CGI_INVALID_ANSI;
            break;
          }
          for (const a of attrs) {
            const [k, v] = a.split('=');
            if (!k || !(k in r.attrs) || v === undefined) error = TpErrors.CGI_INVALID_ANSI;
            else r.attrs[k] = v;
          }
          break;
        }
        case `${ActType.GL}:LAN_WLAN_GUESTNET`:
          for (const r of state.radios) {
            const w = r.stack.split(',')[1]!;
            emit(r.stack, { enable: state.guest[w] ? 1 : 0, name: `guest${w}` });
          }
          break;
        case `${ActType.SET}:LAN_WLAN_MSSIDENTRY`: {
          const w = stack!.split(',')[1]!;
          const enable = attrs.find((a) => a.startsWith('enable='));
          if (!(w in state.guest) || !enable) error = TpErrors.CGI_INVALID_ANSI;
          else state.guest[w] = enable.endsWith('1');
          break;
        }
        case `${ActType.GL}:LAN_HOST_ENTRY`:
          state.hosts.forEach((h, i) =>
            emit(`${i + 1},0,0,0,0,0`, { IPAddress: h.ip, MACAddress: h.mac, hostName: h.hostName, X_TP_ConnType: h.connType, active: 1 }),
          );
          break;
        case `${ActType.GS}:LAN_WLAN_ASSOC_DEV`: {
          const counters: Record<string, number> = {};
          for (const h of state.hosts.filter((x) => x.connType !== 0)) {
            const wlan = h.connType === 3 || h.connType === 4 ? 2 : 1;
            counters[wlan] = (counters[wlan] ?? 0) + 1;
            emit(`1,${wlan},${counters[wlan]},0,0,0`, {
              associatedDeviceMACAddress: h.mac,
              X_TP_TotalPacketsSent: Math.round(h.totalTx / 900),
              X_TP_TotalPacketsReceived: Math.round(h.totalRx / 1200),
            });
          }
          break;
        }
        case `${ActType.GL}:STAT_ENTRY`:
          state.hosts.forEach((h, i) => {
            const rx = randomInt(0, 400_000);
            const tx = Math.round(rx / 8);
            h.totalRx += rx;
            h.totalTx += tx;
            // Field names as reported by a real Archer C55 (Traffic Statistics enabled).
            emit(`${i + 1},0,0,0,0,0`, {
              ipAddress: h.ip,
              macAddress: options.statsWithoutMac ? '' : h.mac,
              totalPkts: Math.round((h.totalRx + h.totalTx) / 900),
              totalBytes: h.totalRx + h.totalTx,
              currPkts: Math.round((rx + tx) / 900),
              currBytes: rx + tx,
              currIcmp: 0,
              currUdp: 0,
              currSyn: 0,
            });
          });
          break;
        case `${ActType.GL}:STAT_CFG`:
          emit('1,0,0,0,0,0', { enable: 1, interval: options.statsInterval ?? 10 });
          break;
        case `${ActType.GS}:WAN_IP_CONN`:
          emit('1,1,1,0,0,0', {
            enable: 1,
            name: state.wanName,
            connectionStatus: 'Connected',
            externalIPAddress: '10.24.181.57',
            defaultGateway: '10.24.181.1',
            MACAddress: '50:C7:BF:8A:2C:01',
          });
          break;
        case `${ActType.GS}:WAN_PPP_CONN`:
          emit('1,1,2,0,0,0', { enable: 0, name: 'pppoe_0_0_d', connectionStatus: 'Disconnected', externalIPAddress: '0.0.0.0', defaultGateway: '0.0.0.0' });
          break;
        case `${ActType.OP}:ACT_REBOOT`:
          state.rebootCount++;
          session = undefined;
          break;
        case `${ActType.CGI}:/cgi/logout`:
          session = undefined;
          break;
        default:
          error = TpErrors.CGI_INVALID_ANSI;
      }
      if (error !== TpErrors.OK) break;
    }

    out.push(`[error]${error}`);
    return `${out.join('\n')}\n`;
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString('utf8');
    const path = (req.url ?? '/').split('?')[0];

    if (req.method === 'GET' && path === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'JSESSIONID=deleted; Path=/' });
      res.end('<html><title>Archer C50 (RouterPilot emulator)</title></html>');
      return;
    }
    if (req.method === 'POST' && path === '/cgi/getParm') {
      seq = randomInt(100_000_000, 999_999_999);
      res.writeHead(200, { 'Content-Type': 'text/javascript' });
      res.end(`var ee="${eHex}";\nvar nn="${nHex}";\nvar seq="${seq}";\n$.ret=0;\n`);
      return;
    }
    if (req.method === 'POST' && path === '/cgi_gdpr') {
      let signed;
      try {
        signed = verifySign(body);
      } catch {
        res.writeHead(500).end();
        return;
      }
      const loginKey = signed.params.get('key');
      if (loginKey) {
        const iv = signed.params.get('iv') ?? '';
        const plain = aesDecrypt(signed.data, loginKey, iv);
        const user = /username=([^\r\n]*)/.exec(plain)?.[1];
        const pass = /password=([^\r\n]*)/.exec(plain)?.[1];
        const ok = user === username && pass === password && signed.params.get('h') === md5Hex(`${username}${password}`);
        if (ok) session = { key: loginKey, iv };
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(aesEncrypt(`$.ret=${ok ? 0 : TpErrors.USER_PWD_NOT_CORRECT};\n`, loginKey, iv));
        return;
      }
      if (!session) {
        res.writeHead(403).end();
        return;
      }
      const current = session;
      const answer = handleActs(aesDecrypt(signed.data, current.key, current.iv));
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(aesEncrypt(answer, current.key, current.iv));
      return;
    }
    res.writeHead(404).end();
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    state,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
