import { describe, expect, it } from 'vitest';
import { DEMO_DEVICES, DEMO_ROUTERS, demoHosts, demoSeedDevices, fakeBrand, seedDevicesFrom } from '../src/demo.js';
import { isDeviceIcon } from '../src/icons.js';

describe('demo home', () => {
  it('has unique addresses and valid labels, and leaves a couple of devices unnamed', () => {
    expect(new Set(DEMO_DEVICES.map((d) => d.mac)).size).toBe(DEMO_DEVICES.length);
    expect(new Set(DEMO_DEVICES.map((d) => d.ip)).size).toBe(DEMO_DEVICES.length);
    for (const d of DEMO_DEVICES) {
      expect(d.mac).toMatch(/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/);
      if (d.label) expect(isDeviceIcon(d.label.icon), d.mac).toBe(true);
    }
    expect(DEMO_DEVICES.filter((d) => !d.label).length).toBeGreaterThanOrEqual(2);
    expect(new Set(DEMO_DEVICES.map((d) => d.label?.group).filter(Boolean)).size).toBeGreaterThanOrEqual(3);
  });

  it('gives the emulated router the same devices', () => {
    expect(demoHosts().map((h) => h.mac.toLowerCase())).toEqual(DEMO_DEVICES.map((d) => d.mac));
  });

  it('never generates more traffic for a device than its router counter holds (no jump at the start of the charts)', () => {
    const steps = 7 * 288;
    const now = Date.now();
    for (const d of demoSeedDevices()) {
      let expected = 0;
      for (let i = 0; i < steps; i++) {
        const t = new Date(now - (steps - i) * 300_000);
        expected += d.presence(t.getHours(), t.getDay()) * d.perStep;
      }
      expect(expected, d.hostname ?? d.mac).toBeLessThan(d.endBytes * 0.95);
    }
  });

  it('can show every other brand with its fake router', async () => {
    for (const name of DEMO_ROUTERS.filter((n) => n !== 'tplink')) {
      const fake = fakeBrand(name as Exclude<(typeof DEMO_ROUTERS)[number], 'tplink'>);
      await fake.driver.connect();
      const devices = await fake.driver.getDevices();
      expect(devices.length, name).toBeGreaterThan(0);
      expect(seedDevicesFrom(devices), name).toHaveLength(devices.length);
      await fake.driver.disconnect();
    }
  });
});
