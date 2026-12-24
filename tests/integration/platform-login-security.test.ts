import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import platformHandler from '../../api/platform.js';

const jwt = (user: string, session: string) =>
  `header.${Buffer.from(JSON.stringify({ sub: user, session_id: session })).toString('base64url')}.signature`;

function request(action: string, body: Record<string, string>) {
  return {
    method: 'POST',
    url: '/api/platform',
    query: { action },
    body,
    headers: {
      host: 'example.test',
      origin: 'https://example.test',
      cookie: 'platform_csrf=test-token',
      'x-csrf-token': 'test-token',
    },
  };
}

function response() {
  const headers: Record<string, unknown> = {};
  const res = {
    statusCode: 0,
    body: '',
    setHeader(name: string, value: unknown) {
      headers[name.toLowerCase()] = value;
    },
    end(body: string) {
      res.body = body;
    },
  };
  return { res, headers };
}

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('platform login security', () => {
  beforeEach(() => {
    vi.stubEnv('SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('SUPABASE_ANON_KEY', 'anon');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('returns 429 when Supabase rate limits password login', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply({}, 429)),
    );
    const { res } = response();
    await platformHandler(request('login', { email: 'a@example.test', password: 'test' }), res);
    expect(res.statusCode).toBe(429);
    expect(JSON.parse(res.body)).toEqual({ error: 'rate_limited' });
  });

  it('uses the same login error for a non-admin account as for an invalid password', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('grant_type=password')) return reply({}, 400);
      throw new Error('Unexpected request');
    });
    vi.stubGlobal('fetch', fetchMock);
    const invalid = response();
    await platformHandler(
      request('login', { email: 'a@example.test', password: 'wrong' }),
      invalid.res,
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes('grant_type=password'))
          return reply({ access_token: 'access', refresh_token: 'refresh' });
        if (url.endsWith('/auth/v1/user')) return reply({ id: 'ordinary-user' });
        if (url.endsWith('/functions/v1/platform-admin')) {
          const action = JSON.parse(String(init?.body)).action;
          return reply(
            { error: 'forbidden' },
            action === 'whoami' || action === 'bootstrap' ? 403 : 200,
          );
        }
        throw new Error('Unexpected request');
      }),
    );
    const nonAdmin = response();
    await platformHandler(
      request('login', { email: 'a@example.test', password: 'valid-password' }),
      nonAdmin.res,
    );
    expect(nonAdmin.res.statusCode).toBe(invalid.res.statusCode);
    expect(JSON.parse(nonAdmin.res.body)).toEqual(JSON.parse(invalid.res.body));
    expect(nonAdmin.headers['set-cookie']).toBeUndefined();
  });

  it('keeps first platform-admin bootstrap and authorized login working', async () => {
    let bootstrapped = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes('grant_type=password'))
          return reply({ access_token: 'access', refresh_token: 'refresh' });
        if (url.endsWith('/auth/v1/user')) return reply({ id: 'platform-owner' });
        if (url.endsWith('/functions/v1/platform-admin')) {
          const action = JSON.parse(String(init?.body)).action;
          if (action === 'bootstrap') {
            bootstrapped = true;
            return reply({ ok: true });
          }
          if (action === 'whoami') {
            return bootstrapped
              ? reply({ data: { role: 'owner', mfa_required: true } })
              : reply({ error: 'forbidden' }, 403);
          }
          return reply({ ok: true });
        }
        throw new Error('Unexpected request');
      }),
    );
    const { res, headers } = response();
    await platformHandler(
      request('login', { email: 'a@example.test', password: 'valid-password' }),
      res,
    );
    expect(bootstrapped).toBe(true);
    expect(res.statusCode).toBe(200);
    expect(headers['set-cookie']).toBeDefined();
  });

  it.each([
    ['other-user', 'session-a'],
    ['user-a', 'session-b'],
  ])('rejects a refresh token for a different user or session (%s, %s)', async (user, session) => {
    const original = jwt('user-a', 'session-a');
    const rotated = jwt(user, session);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes('grant_type=refresh_token'))
          return reply({ access_token: rotated, refresh_token: 'new' });
        if (url.endsWith('/auth/v1/user')) {
          const token = (init?.headers as Record<string, string>).Authorization;
          return reply({ id: token === `Bearer ${original}` ? 'user-a' : user });
        }
        throw new Error('Unexpected request');
      }),
    );
    const { res, headers } = response();
    await platformHandler(
      request('migrate', { access_token: original, refresh_token: 'old' }),
      res,
    );
    expect(res.statusCode).toBe(401);
    expect(JSON.parse(res.body)).toEqual({ error: 'invalid_session' });
    expect(headers['set-cookie']).toBeUndefined();
  });

  it('migrates the verified matching session with the rotated refresh token', async () => {
    const original = jwt('user-a', 'session-a');
    const rotated = jwt('user-a', 'session-a');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('grant_type=refresh_token'))
          return reply({ access_token: rotated, refresh_token: 'new' });
        if (url.endsWith('/auth/v1/user')) return reply({ id: 'user-a' });
        if (url.endsWith('/functions/v1/platform-admin'))
          return reply({ data: { mfa_required: true } });
        throw new Error('Unexpected request');
      }),
    );
    const { res, headers } = response();
    await platformHandler(
      request('migrate', { access_token: original, refresh_token: 'old' }),
      res,
    );
    expect(res.statusCode).toBe(200);
    const cookie = (headers['set-cookie'] as string[])[0].split(';')[0].split('=')[1];
    const session = JSON.parse(Buffer.from(decodeURIComponent(cookie), 'base64url').toString());
    expect(session.refresh_token).toBe('new');
  });

  it('does not exchange a rejected access token', async () => {
    const fetchMock = vi.fn(async () => reply({}, 401));
    vi.stubGlobal('fetch', fetchMock);
    const { res } = response();
    await platformHandler(
      request('migrate', { access_token: jwt('u', 's'), refresh_token: 'old' }),
      res,
    );
    expect(res.statusCode).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
