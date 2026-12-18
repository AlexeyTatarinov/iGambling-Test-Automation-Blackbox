import { expect, test } from '@playwright/test';
import { normalizeProxy } from '../../lib/proxy';

test('proxy: provider format becomes a URL', () => {
  expect(normalizeProxy('http://proxy.example:1000:user7:pAss_country-BR')).toBe('http://user7:pAss_country-BR@proxy.example:1000');
  expect(normalizeProxy('proxy.example:1000:user:pa:s@s')).toBe('http://user:pa%3As%40s@proxy.example:1000');
  expect(normalizeProxy('  proxy.example:1000 ')).toBe('http://proxy.example:1000');
});

test('proxy: URLs stay as they are', () => {
  expect(normalizeProxy('http://user:pass@proxy.example:1000')).toBe('http://user:pass@proxy.example:1000');
  expect(normalizeProxy('socks5://proxy.example:1080')).toBe('socks5://proxy.example:1080');
});

test('proxy: bad values are refused', () => {
  for (const bad of ['hello', 'ftp://proxy.example:21', 'socks5://proxy.example:1080:user:pass']) {
    expect(() => normalizeProxy(bad), bad).toThrow();
  }
});
