import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { webcrypto } from 'node:crypto';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';

// Run the Edge handler with a simulated Auth service and rate counter.
function harness(
  options: {
    passwordValid?: boolean;
    ipAllowed?: boolean;
    emailAllowed?: boolean;
    hasMembership?: boolean;
    authStatus?: number;
  } = {},
) {
  let handler: (req: Request) => Promise<Response>;
  const rpc = vi.fn(async (name: string, args: { p_key: string }) => ({
    error: null,
    data:
      name === 'public_rate_allowed'
        ? options.ipAllowed !== false
        : args.p_key.startsWith('email:')
          ? options.emailAllowed !== false
          : true,
  }));
  const signIn = vi.fn(async () =>
    options.passwordValid
      ? {
          data: {
            session: { access_token: 'access', refresh_token: 'refresh' },
            user: { id: 'user' },
          },
          error: null,
        }
      : { data: {}, error: { status: options.authStatus ?? 400 } },
  );
  const signOut = vi.fn(async () => ({ error: null }));
  const createClient = () => ({
    rpc,
    auth: { signInWithPassword: signIn, admin: { signOut } },
    from: () => ({
      select: () => ({
        eq: async () => ({
          data: [
            {
              role: 'owner',
              tenants:
                options.hasMembership === false
                  ? { slug: 'another-studio', config: { name: 'Private studio' } }
                  : { slug: 'demo', config: { name: 'Demo' } },
            },
          ],
          error: null,
        }),
      }),
    }),
  });
  const source = readFileSync('supabase/functions/owner-login/index.ts', 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  runInNewContext(code, {
    exports: {},
    require: (name: string) =>
      name.includes('observability')
        ? {
            withEdgeObservability:
              (
                _name: string,
                fn: (req: Request, ctx: { requestId: string }) => Promise<Response>,
              ) =>
              (req: Request) =>
                fn(req, { requestId: 'test' }),
            jsonLog: () => undefined,
          }
        : { createClient },
    Deno: {
      env: {
        get: (key: string) =>
          (
            ({
              SUPABASE_URL: 'https://example.supabase.co',
              SUPABASE_ANON_KEY: 'anon',
              SUPABASE_SERVICE_ROLE_KEY: 'service',
              PLATFORM_PROXY_SECRET: 'a'.repeat(32),
            }) as Record<string, string>
          )[key],
      },
      serve: (fn: typeof handler) => {
        handler = fn;
      },
    },
    Request,
    Response,
    Headers,
    URL,
    TextEncoder,
    Uint8Array,
    crypto: webcrypto,
  });
  const request = () =>
    handler(
      new Request('https://example.supabase.co/functions/v1/owner-login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-proxy-secret': 'a'.repeat(32),
          'x-real-ip': '192.0.2.1',
        },
        body: JSON.stringify({ email: 'owner@example.test', password: 'password', slug: 'demo' }),
      }),
    );
  return { request, rpc, signIn, signOut };
}

describe('owner login failure limits', () => {
  it('allows a valid password even after email failures without consuming counters', async () => {
    const h = harness({ passwordValid: true, emailAllowed: false });
    expect((await h.request()).status).toBe(200);
    expect(h.signIn).toHaveBeenCalledOnce();
    expect(h.rpc.mock.calls.map(([name]) => name)).toEqual(['public_rate_allowed']);
    expect(h.rpc.mock.calls[0][1].p_key).toMatch(/^ip:/);
  });
  it('records failed passwords and returns 429 for an exhausted email bucket', async () => {
    const h = harness({ emailAllowed: false });
    const response = await h.request();
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: 'rate_limited' });
    expect(h.rpc.mock.calls.filter(([name]) => name === 'consume_public_rate')).toHaveLength(2);
  });
  it('blocks an IP flood before contacting Auth', async () => {
    const h = harness({ ipAllowed: false });
    expect((await h.request()).status).toBe(429);
    expect(h.signIn).not.toHaveBeenCalled();
  });
  it('does not count upstream rate limits as bad passwords', async () => {
    const h = harness({ authStatus: 429 });
    expect((await h.request()).status).toBe(429);
    expect(h.rpc.mock.calls).toHaveLength(1);
  });
  it('returns a generic credentials error without exposing the account or other organizations', async () => {
    const h = harness({ passwordValid: true, hasMembership: false });
    const response = await h.request();
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'bad_credentials' });
    expect(h.signOut).toHaveBeenCalledOnce();
  });
});
