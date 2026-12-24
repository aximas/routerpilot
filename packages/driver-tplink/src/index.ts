import type { DriverDescriptor } from '@routerpilot/core';
import { TpLinkCgiGdprDriver } from './driver.js';

export { CgiGdprClient, RouterBusyError, TpLinkError } from './client.js';
export { TpLinkCgiGdprDriver, parseChannelList } from './driver.js';
export * from './protocol.js';
export { startEmulator, type EmulatorHost, type EmulatorOptions, type RunningEmulator } from './emulator.js';

export const tplinkArcher: DriverDescriptor = {
  id: 'tplink-archer-gdpr',
  name: 'TP-Link Archer (C50, C20 and similar AC models)',
  vendor: 'TP-Link',
  testedModels: ['Archer C50 v4'],
  diagnostics: ['LAN_HOST_ENTRY', 'LAN_WLAN', 'LAN_WLAN_ASSOC_DEV', 'LAN_WLAN_GUESTNET', 'STAT_CFG', 'STAT_ENTRY', 'WAN_IP_CONN', 'WAN_PPP_CONN'],
  defaultHost: 'http://192.168.0.1',
  defaultUsername: 'admin',
  create: (credentials) => new TpLinkCgiGdprDriver({ ...credentials, rsaMode: 'pkcs1' }),
};

export const tplinkN: DriverDescriptor = {
  id: 'tplink-n-gdpr',
  name: 'TP-Link TL-WR841N / TL-WR840N and similar N models',
  vendor: 'TP-Link',
  testedModels: ['TL-WR841N v14'],
  diagnostics: ['LAN_HOST_ENTRY', 'LAN_WLAN', 'LAN_WLAN_ASSOC_DEV', 'LAN_WLAN_GUESTNET', 'STAT_CFG', 'STAT_ENTRY', 'WAN_IP_CONN', 'WAN_PPP_CONN'],
  defaultHost: 'http://192.168.0.1',
  defaultUsername: 'admin',
  create: (credentials) => new TpLinkCgiGdprDriver({ ...credentials, rsaMode: 'raw' }),
};

export const drivers: DriverDescriptor[] = [tplinkArcher, tplinkN];
