// Serves the static site and eBay's Marketplace Account Deletion endpoint.
// Guide: https://developer.ebay.com/develop/guides/marketplace-user-account-deletion
// GET  ?challenge_code=… → {"challengeResponse": sha256hex(challengeCode + verificationToken + endpoint)}
// POST (deletion notice) → 204. We store no eBay user data (only listing prices and item ids),
// so there is nothing to delete; acknowledging stops eBay from retrying.

import { handleApi } from '../src/app/api';
import type { AiBinding } from '../src/vision/providers';

export interface Env {
  EBAY_CLIENT_ID?: string;
  EBAY_CLIENT_SECRET?: string;
  ASSETS: { fetch(req: Request): Promise<Response> };
  EBAY_VERIFICATION_TOKEN?: string;
  EBAY_DELETION_ENDPOINT: string;
  AI?: AiBinding;
  VISION_PROVIDER?: string;
  VISION_MODEL?: string;
  VISION_CROSS_CHECK?: string;
  ANTHROPIC_API_KEY?: string;
}

export async function challengeResponse(code: string, token: string, endpoint: string): Promise<string> {
  const data = new TextEncoder().encode(code + token + endpoint);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/ebay/account-deletion') {
      if (req.method === 'GET') {
        const code = url.searchParams.get('challenge_code');
        if (!code) return new Response('Missing challenge_code', { status: 400 });
        if (!env.EBAY_VERIFICATION_TOKEN) return new Response('Not configured', { status: 503 });
        const body = JSON.stringify({ challengeResponse: await challengeResponse(code, env.EBAY_VERIFICATION_TOKEN, env.EBAY_DELETION_ENDPOINT) });
        return new Response(body, { headers: { 'Content-Type': 'application/json' } });
      }
      if (req.method === 'POST') return new Response(null, { status: 204 });
      return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, POST' } });
    }
    if (url.pathname.startsWith('/v1/')) return handleApi(req, env);
    return env.ASSETS.fetch(req);
  },
};
