import type { DriverDescriptor } from '@routerpilot/core';
import { OpenWrtDriver } from './driver.js';

export { OpenWrtDriver, type OpenWrtOptions } from './driver.js';
export { UbusClient, UbusError } from './ubus.js';
export { createFakeOpenWrt, type FakeOpenWrt, type FakeOpenWrtOptions } from './emulator.js';

export const openwrt: DriverDescriptor = {
  id: 'openwrt-ubus',
  name: 'OpenWrt (LuCI, ubus)',
  vendor: 'OpenWrt',
  maturity: 'experimental',
  testedModels: [],
  diagnostics: ['system board', 'network.interface dump', 'network.wireless status', 'iwinfo devices', 'luci-rpc getDHCPLeases', 'file read {\'path\':\'/proc/net/arp\'}'],
  defaultHost: 'http://192.168.1.1',
  defaultUsername: 'root',
  create: (credentials) => new OpenWrtDriver(credentials),
};

export const drivers: DriverDescriptor[] = [openwrt];
