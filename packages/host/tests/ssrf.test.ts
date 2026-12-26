import { describe, expect, it } from 'vitest';
import { assertSafeEndpointUrlSync, assertSafeFetchUrl, isPrivateOrBlockedIp } from '../src/util/ssrf.js';

describe('SSRF private-network policy', () => {
  it('keeps private networks blocked by default and allows them only when explicitly enabled', () => {
    for (const ip of ['10.0.0.1', '172.16.0.1', '192.168.1.170', '100.64.0.1', 'fc00::1', 'fd12:3456::1', '::ffff:192.168.1.170']) {
      expect(isPrivateOrBlockedIp(ip, false)).toBe(true);
      expect(isPrivateOrBlockedIp(ip, false, true)).toBe(false);
    }
  });

  it('always blocks cloud metadata and link-local destinations', () => {
    for (const url of [
      'http://169.254.169.254/latest/meta-data/',
      'http://169.254.10.20/',
      'http://[fe80::1]/',
      'http://metadata.google.internal/',
      'http://metadata.internal/',
    ]) {
      expect(() => assertSafeEndpointUrlSync(url, true, true)).toThrow(/SSRF blocked/);
    }
  });

  it('checks every DNS result under the selected policy', async () => {
    const lookup = async () => [
      { address: '198.51.100.10' },
      { address: '192.168.1.170' },
    ];
    await expect(assertSafeFetchUrl('https://mcp.example.test/mcp', false, lookup)).rejects.toThrow(/192\.168\.1\.170/);
    await expect(assertSafeFetchUrl('https://mcp.example.test/mcp', false, lookup, true)).resolves.toBeInstanceOf(URL);
  });

  it('does not let private-network allowance accept invalid, wildcard, or multicast addresses', () => {
    for (const url of ['http://0.0.0.0/', 'http://224.0.0.1/', 'http://[::]/', 'http://[ff02::1]/']) {
      expect(() => assertSafeEndpointUrlSync(url, true, true)).toThrow(/SSRF blocked/);
    }
  });
});
