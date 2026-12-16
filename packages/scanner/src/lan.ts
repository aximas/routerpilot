/**
 * Finds devices on the local network without any router access:
 * we poke every address of the subnet so the OS learns their MAC addresses,
 * then read the ARP table.
 */
import { execFile } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { promises as dns } from 'node:dns';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { promisify } from 'node:util';

const run = promisify(execFile);

export interface LanNeighbour {
  ip: string;
  mac: string;
  hostname?: string;
  interface?: string;
}

const BAD_MACS = /^(00:00:00:00:00:00|ff:ff:ff:ff:ff:ff|01:00:5e:.*|33:33:.*)$/;

/** macOS prints "a:b:c" without leading zeros; normalise to "0a:0b:0c". */
function fixMac(mac: string): string {
  return mac
    .toLowerCase()
    .replace(/-/g, ':')
    .split(':')
    .map((p) => p.padStart(2, '0'))
    .join(':');
}

export function parseArpTable(text: string): LanNeighbour[] {
  const out: LanNeighbour[] = [];
  for (const line of text.split(/\r?\n/)) {
    // macOS / BSD: ? (192.168.0.1) at 50:c7:bf:8a:2c:1 on en0 ifscope [ethernet]
    const bsd = /\((\d+\.\d+\.\d+\.\d+)\) at ([0-9a-f]{1,2}(?::[0-9a-f]{1,2}){5}) on (\S+)/i.exec(line);
    // Windows: 192.168.0.1   50-c7-bf-8a-2c-01   dynamic
    const win = /^\s*(\d+\.\d+\.\d+\.\d+)\s+([0-9a-f]{2}(?:-[0-9a-f]{2}){5})\s+/i.exec(line);
    // Linux /proc/net/arp: 192.168.0.1  0x1  0x2  50:c7:bf:8a:2c:01  *  wlan0
    const proc = /^(\d+\.\d+\.\d+\.\d+)\s+0x\w+\s+(0x\w+)\s+([0-9a-f]{2}(?::[0-9a-f]{2}){5})\s+\S+\s+(\S+)/i.exec(line);
    // Linux `ip neigh`: 192.168.0.1 dev wlan0 lladdr 50:c7:bf:8a:2c:01 REACHABLE
    const ipn = /^(\d+\.\d+\.\d+\.\d+) dev (\S+) lladdr ([0-9a-f:]{17})/i.exec(line);

    let entry: LanNeighbour | undefined;
    if (bsd) entry = { ip: bsd[1]!, mac: fixMac(bsd[2]!), interface: bsd[3] };
    else if (win) entry = { ip: win[1]!, mac: fixMac(win[2]!) };
    else if (proc && proc[2] !== '0x0') entry = { ip: proc[1]!, mac: fixMac(proc[3]!), interface: proc[4] };
    else if (ipn) entry = { ip: ipn[1]!, mac: fixMac(ipn[3]!), interface: ipn[2] };

    if (entry && !BAD_MACS.test(entry.mac) && !entry.ip.endsWith('.255')) out.push(entry);
  }
  // One entry per IP.
  return [...new Map(out.map((e) => [e.ip, e])).values()];
}

function ipToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

function intToIp(n: number): string {
  return [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');
}

/** Hosts of every private IPv4 subnet we are on. Large subnets are trimmed to our /24. */
export function localSubnetHosts(): string[] {
  const hosts = new Set<string>();
  for (const addrs of Object.values(networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (!/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) continue;
      let mask = ipToInt(a.netmask);
      if (mask < ipToInt('255.255.255.0')) mask = ipToInt('255.255.255.0');
      const network = ipToInt(a.address) & mask;
      const broadcast = (network | ~mask) >>> 0;
      for (let ip = network + 1; ip < broadcast; ip++) if (ip !== ipToInt(a.address)) hosts.add(intToIp(ip));
    }
  }
  return [...hosts];
}

async function poke(hosts: string[]): Promise<void> {
  const socket = createSocket('udp4');
  const payload = Buffer.from('routerpilot');
  await Promise.all(
    hosts.map(
      (ip) =>
        new Promise<void>((resolve) => {
          // Port 9 = "discard": nobody answers, but the OS must resolve the MAC first.
          socket.send(payload, 9, ip, () => resolve());
        }),
    ),
  );
  await new Promise((r) => setTimeout(r, 1500));
  socket.close();
}

async function readArp(): Promise<string> {
  if (process.platform === 'linux') {
    try {
      return await readFile('/proc/net/arp', 'utf8');
    } catch {
      return (await run('ip', ['neigh'])).stdout;
    }
  }
  const args = process.platform === 'win32' ? ['-a'] : ['-an'];
  return (await run('arp', args, { windowsHide: true })).stdout;
}

async function reverseName(ip: string): Promise<string | undefined> {
  try {
    const names = await Promise.race([
      dns.reverse(ip),
      new Promise<string[]>((_, reject) => setTimeout(() => reject(new Error('timeout')), 800)),
    ]);
    return names[0];
  } catch {
    return undefined;
  }
}

export async function discoverLan(): Promise<LanNeighbour[]> {
  await poke(localSubnetHosts());
  const neighbours = parseArpTable(await readArp());
  await Promise.all(
    neighbours.map(async (n) => {
      n.hostname = await reverseName(n.ip);
    }),
  );
  return neighbours.sort((a, b) => ipToInt(a.ip) - ipToInt(b.ip));
}
