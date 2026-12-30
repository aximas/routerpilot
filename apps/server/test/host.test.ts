import { describe, expect, it } from 'vitest';
import { normalizeHost, ValidationError } from '../src/service.js';

describe('normalizeHost', () => {
  it('accepts what people paste from the browser bar', () => {
    expect(normalizeHost('http://192.168.100.1/')).toBe('http://192.168.100.1');
    expect(normalizeHost('  192.168.100.1  ')).toBe('http://192.168.100.1');
    expect(normalizeHost('tplinkwifi.net')).toBe('http://tplinkwifi.net');
    expect(normalizeHost('https://10.0.0.1:8443/index.html')).toBe('https://10.0.0.1:8443');
    expect(normalizeHost('192.168.1.1:8080/')).toBe('http://192.168.1.1:8080');
  });
  it('rejects nonsense with a validation error', () => {
    expect(() => normalizeHost('http://')).toThrow(ValidationError);
    expect(() => normalizeHost('a b c')).toThrow(ValidationError);
  });
});
