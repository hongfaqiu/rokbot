import { describe, expect, it } from 'vitest';
import { resolveSafePostLoginRedirect } from '../src/components/login/LoginPage';

describe('resolveSafePostLoginRedirect', () => {
  it('accepts same-origin plugin paths and strips sensitive query params', () => {
    expect(
      resolveSafePostLoginRedirect(
        '/plugins/agy-remote/c/conv-1?machine=mbp-1&ticket=t1&token=tok&prompt=secret',
        'http://127.0.0.1:44479',
      ),
    ).toBe('/plugins/agy-remote/c/conv-1?machine=mbp-1');

    expect(
      resolveSafePostLoginRedirect('/plugin-ui/custom-plugin/?theme=dark#view', 'https://hub.rokbot.dev'),
    ).toBe('/plugin-ui/custom-plugin/?theme=dark#view');
  });

  it('rejects external URLs, protocol-relative URLs, traversal, and non-plugin paths', () => {
    expect(resolveSafePostLoginRedirect('https://evil.example/plugins/agy-remote/', 'http://127.0.0.1:44479')).toBeNull();
    expect(resolveSafePostLoginRedirect('//evil.example/plugins/agy-remote/', 'http://127.0.0.1:44479')).toBeNull();
    expect(resolveSafePostLoginRedirect('/plugins/../admin/', 'http://127.0.0.1:44479')).toBeNull();
    expect(resolveSafePostLoginRedirect('/web/', 'http://127.0.0.1:44479')).toBeNull();
    expect(resolveSafePostLoginRedirect('/admin/', 'http://127.0.0.1:44479')).toBeNull();
    expect(resolveSafePostLoginRedirect('javascript:alert(1)', 'http://127.0.0.1:44479')).toBeNull();
  });
});
