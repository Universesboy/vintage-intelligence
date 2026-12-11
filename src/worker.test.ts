import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import worker, { challengeResponse } from '../worker/index';

const endpoint = 'https://example.workers.dev/ebay/account-deletion';
const token = 'tok_0123456789abcdef0123456789abcdef';
const env = { ASSETS: { fetch: async () => new Response('asset') }, EBAY_VERIFICATION_TOKEN: token, EBAY_DELETION_ENDPOINT: endpoint };

describe('eBay account deletion endpoint', () => {
  it('hashes challenge + token + endpoint in that order', async () => {
    const expected = createHash('sha256').update('abc' + token + endpoint).digest('hex');
    expect(await challengeResponse('abc', token, endpoint)).toBe(expected);
  });
  it('answers the GET challenge as JSON', async () => {
    const res = await worker.fetch(new Request('https://x/ebay/account-deletion?challenge_code=abc'), env);
    expect(res.headers.get('content-type')).toBe('application/json');
    const body = await res.json() as { challengeResponse: string };
    expect(body.challengeResponse).toBe(createHash('sha256').update('abc' + token + endpoint).digest('hex'));
  });
  it('acknowledges POST notifications with 204', async () => {
    const res = await worker.fetch(new Request('https://x/ebay/account-deletion', { method: 'POST', body: '{}' }), env);
    expect(res.status).toBe(204);
  });
  it('passes other paths to static assets', async () => {
    const res = await worker.fetch(new Request('https://x/'), env);
    expect(await res.text()).toBe('asset');
  });
});
