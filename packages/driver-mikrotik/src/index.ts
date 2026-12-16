import type { DriverDescriptor } from '@routerpilot/core';
import { MikroTikDriver } from './driver.js';

export { MikroTikDriver, type MikroTikOptions } from './driver.js';
export { RestClient, RestError } from './rest.js';
export { createFakeMikroTik, type FakeMikroTik, type FakeMikroTikOptions } from './emulator.js';

export const mikrotik: DriverDescriptor = {
  id: 'mikrotik-rest',
  name: 'MikroTik RouterOS 7 (REST API)',
  vendor: 'MikroTik',
  maturity: 'experimental',
  testedModels: [],
  diagnostics: ['/system/resource', '/system/routerboard', '/ip/route?dst-address=0.0.0.0/0', '/ip/dhcp-client', '/interface/wifi', '/interface/wireless', '/interface/wifi/registration-table', '/interface/wireless/registration-table', '/ip/arp', '/ip/dhcp-server/lease'],
  defaultHost: 'http://192.168.88.1',
  defaultUsername: 'admin',
  create: (credentials) => new MikroTikDriver(credentials),
};

export const drivers: DriverDescriptor[] = [mikrotik];
