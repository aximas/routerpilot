import type { DriverDescriptor } from '@routerpilot/core';
import { DEVICES_PAGE, HuaweiDriver, INFO_PAGE } from './driver.js';

export { HuaweiDriver, parseCalls, type HuaweiOptions } from './driver.js';
export { HuaweiClient, HuaweiLockedError } from './client.js';
export { createFakeHuawei, type FakeHuawei, type FakeHuaweiOptions } from './emulator.js';

export const huawei: DriverDescriptor = {
  id: 'huawei-echolife',
  name: 'Huawei EchoLife GPON terminal (HG8145V5, EG8145V5...)',
  vendor: 'Huawei',
  maturity: 'experimental',
  testedModels: [],
  diagnostics: [DEVICES_PAGE, INFO_PAGE],
  defaultHost: 'http://192.168.100.1',
  defaultUsername: 'root',
  create: (credentials) => new HuaweiDriver(credentials),
};

export const drivers: DriverDescriptor[] = [huawei];
