import type { DriverDescriptor } from '@routerpilot/core';
import { KeeneticDriver } from './driver.js';

export { KeeneticDriver, type KeeneticOptions } from './driver.js';
export { RciClient, RciError } from './client.js';
export { createFakeKeenetic, type FakeKeenetic, type FakeKeeneticOptions } from './emulator.js';

export const keenetic: DriverDescriptor = {
  id: 'keenetic-rci',
  name: 'Keenetic (NDMS web API)',
  vendor: 'Keenetic',
  maturity: 'experimental',
  testedModels: [],
  diagnostics: ['show/version', 'show/interface', 'show/ip/hotspot'],
  defaultHost: 'http://192.168.1.1',
  defaultUsername: 'admin',
  create: (credentials) => new KeeneticDriver(credentials),
};

export const drivers: DriverDescriptor[] = [keenetic];
