import { describe, expect, it } from 'vitest';
import { PUBLIC_SITE_URL, resolvePublicOrigin } from './publicUrl';

describe('resolvePublicOrigin', () => {
  it('uses the canonical domain for the production host and old deployment aliases', () => {
    expect(resolvePublicOrigin({ hostname: 'www.renvio.tech', origin: 'https://www.renvio.tech' })).toBe(PUBLIC_SITE_URL);
    expect(resolvePublicOrigin({ hostname: 'renvio.tech', origin: 'https://renvio.tech' })).toBe(PUBLIC_SITE_URL);
    expect(resolvePublicOrigin({ hostname: 'studio-omega-lemon-53.vercel.app', origin: 'https://studio-omega-lemon-53.vercel.app' })).toBe(PUBLIC_SITE_URL);
    expect(resolvePublicOrigin({ hostname: 'studio-hs-projects-9884e266.vercel.app', origin: 'https://studio-hs-projects-9884e266.vercel.app' })).toBe(PUBLIC_SITE_URL);
  });

  it('keeps the current origin for local development', () => {
    expect(resolvePublicOrigin({ hostname: 'localhost', origin: 'http://localhost:5173' })).toBe('http://localhost:5173');
    expect(resolvePublicOrigin({ hostname: '127.0.0.1', origin: 'http://127.0.0.1:4173' })).toBe('http://127.0.0.1:4173');
    expect(resolvePublicOrigin({ hostname: '[::1]', origin: 'http://[::1]:5173' })).toBe('http://[::1]:5173');
    expect(resolvePublicOrigin({ hostname: 'app.localhost', origin: 'http://app.localhost:5173' })).toBe('http://app.localhost:5173');
  });

  it('falls back to the canonical domain without a browser location', () => {
    expect(resolvePublicOrigin(null)).toBe(PUBLIC_SITE_URL);
  });
});
