import type { DriverDescriptor } from '@routerpilot/core';
import { AsusDriver } from './driver.js';

export { AsusDriver, type AsusOptions } from './driver.js';
export { AsusClient, AsusLockedError } from './client.js';
export { createFakeAsus, type FakeAsus, type FakeAsusOptions } from './emulator.js';

export const asus: DriverDescriptor = {
  id: 'asus-asuswrt',
  name: 'ASUS (AsusWRT, stock or Merlin)',
  vendor: 'ASUS',
  maturity: 'experimental',
  testedModels: [],
  diagnostics: ['get_clientlist()', 'nvram_get(productid)', 'nvram_get(firmver)', 'nvram_get(buildno)', 'nvram_get(wan0_state_t)', 'nvram_get(wan0_proto)', 'nvram_get(wl0_chanspec)', 'nvram_get(wl0_nband)', 'nvram_get(wl0_radio)', 'nvram_get(wl1_chanspec)', 'nvram_get(wl1_nband)', 'nvram_get(wl0.1_bss_enabled)'],
  defaultHost: 'http://192.168.50.1',
  defaultUsername: 'admin',
  create: (credentials) => new AsusDriver(credentials),
};

export const drivers: DriverDescriptor[] = [asus];
