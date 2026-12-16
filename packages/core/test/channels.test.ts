import { describe, expect, it } from 'vitest';
import { analyzeChannels, percentToDbm, type ScannedNetwork } from '../src/channels.js';

const net = (channel: number, signalDbm: number, ssid = `n${channel}`): ScannedNetwork => ({
  ssid,
  channel,
  signalDbm,
  band: channel <= 14 ? '2.4GHz' : '5GHz',
});

describe('analyzeChannels 2.4 GHz', () => {
  it('recommends the emptiest of 1/6/11', () => {
    const report = analyzeChannels([net(1, -40), net(1, -50), net(6, -45), net(11, -85)], { band: '2.4GHz' });
    expect(report.best).toBe(11);
  });

  it('counts overlapping neighbours, not only exact matches', () => {
    // A strong network on 9 hurts 11 more than a weak one on 6 hurts 6.
    const report = analyzeChannels([net(9, -35), net(6, -90), net(1, -40)], { band: '2.4GHz' });
    expect(report.best).toBe(6);
  });

  it('ignores our own network', () => {
    const report = analyzeChannels([net(6, -30, 'Home'), net(1, -60), net(11, -60)], {
      band: '2.4GHz',
      ignoreSsids: ['Home'],
    });
    expect(report.best).toBe(6);
  });

  it('keeps the current channel when the gain is marginal', () => {
    const report = analyzeChannels([net(1, -80), net(6, -78), net(11, -79)], { band: '2.4GHz', current: 1 });
    expect(report.best).toBe(1);
    expect(report.improvement).toBe('none');
  });

  it('flags a big improvement when the current channel is crowded', () => {
    const report = analyzeChannels([net(6, -35), net(6, -40), net(7, -45)], { band: '2.4GHz', current: 6 });
    expect(report.best).not.toBe(6);
    expect(report.improvement).toBe('big');
  });

  it('only recommends channels the router allows', () => {
    const report = analyzeChannels([net(1, -30), net(6, -30)], { band: '2.4GHz', allowedChannels: [1, 2, 3, 4, 5, 6] });
    expect([1, 6]).toContain(report.best);
  });
});

describe('analyzeChannels 5 GHz', () => {
  it('prefers non-DFS channels away from busy 80 MHz blocks', () => {
    const report = analyzeChannels([net(36, -45), net(44, -50), net(149, -80)], { band: '5GHz' });
    expect(report.best).toBeGreaterThanOrEqual(149);
    expect(report.best).not.toBe(149);
  });
});

describe('percentToDbm', () => {
  it('maps the Windows/NetworkManager scale', () => {
    expect(percentToDbm(100)).toBe(-50);
    expect(percentToDbm(0)).toBe(-100);
  });
});
