import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runSubAction } from './shared.logic';

const jsonResponse = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const requestBody = (call: unknown[]) => JSON.parse(String((call[1] as RequestInit).body));

describe('subscription action retries', () => {
  beforeEach(() => window.sessionStorage.clear());
  afterEach(() => {
    window.sessionStorage.clear();
    vi.unstubAllGlobals();
  });

  it('reuses the same idempotency key after a failed request', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(503, { error: 'temporarily_unavailable' }))
      .mockResolvedValueOnce(jsonResponse(200, { data: { ok: true } }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(runSubAction('sub-1', 'resume')).rejects.toThrow('temporarily_unavailable');
    await runSubAction('sub-1', 'resume');

    const firstBody = requestBody(fetchMock.mock.calls[0]!);
    const retryBody = requestBody(fetchMock.mock.calls[1]!);
    expect(retryBody.body.idempotency_key).toBe(firstBody.body.idempotency_key);
  });

  it('creates a fresh key after a successful action', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { data: { ok: true } }));
    vi.stubGlobal('fetch', fetchMock);

    await runSubAction('sub-1', 'resume');
    await runSubAction('sub-1', 'resume');

    const firstBody = requestBody(fetchMock.mock.calls[0]!);
    const secondBody = requestBody(fetchMock.mock.calls[1]!);
    expect(secondBody.body.idempotency_key).not.toBe(firstBody.body.idempotency_key);
  });
});
