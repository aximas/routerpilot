import type { DriverDescriptor } from '@routerpilot/core';
import { drivers as asus } from '@routerpilot/driver-asus';
import { drivers as huawei } from '@routerpilot/driver-huawei';
import { drivers as keenetic } from '@routerpilot/driver-keenetic';
import { drivers as mikrotik } from '@routerpilot/driver-mikrotik';
import { drivers as openwrt } from '@routerpilot/driver-openwrt';
import { drivers as tplink } from '@routerpilot/driver-tplink';

/**
 * Every router the panel can talk to. To add one: create packages/driver-<name>,
 * export a `drivers` array from it, add it here (see CONTRIBUTING.md).
 */
export const allDrivers: DriverDescriptor[] = [...tplink, ...openwrt, ...mikrotik, ...keenetic, ...asus, ...huawei];
