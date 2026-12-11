/**
 * /v1 JSON API used by site/app/. Runs inside the Worker.
 * eBay API License §8.1(c): listing data shown must be ≤ 6 h old → TTL_MS below.
 * Nothing is written to durable storage; caches are the Cloudflare Cache API (per data centre)
 * plus an in-isolate map, both expiring after 6 h.
 */
import { PROBE_REFS } from '../kb/probe-references';
import { fetchEcbDaily, type FxTable } from '../fx/ecb';
import type { EbayCreds } from '../connectors/ebay';
import type { Province, TripLength } from '../cost/landed';
import { buildQuote, marketBand, refId, findRefById, type MarketBand, type QuoteInput } from './quote';

export const TTL_MS = 6 * 3600 * 1000;
const PROVINCES = ['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'] as const;
const TRIPS = ['under_24h', '24_to_48h', '48h_plus'] as const;

export interface ApiEnv { EBAY_CLIENT_ID?: string; EBAY_CLIENT_SECRET?: string }

const mem = new Map<string, { at: number; value: unknown }>();

/** Get-or-compute with a 6 h TTL. Uses the Cache API when present (Workers), else memory only (tests). */
export async function cached<T>(key: string, make: () => Promise<T>, now = Date.now()): Promise<{ value: T; hit: boolean }> {
  const m = mem.get(key);
  if (m && now - m.at < TTL_MS) return { value: m.value as T, hit: true };
  const cache = (globalThis as { caches?: { default?: Cache } }).caches?.default;
  const req = new Request(`https://cache.internal/${encodeURIComponent(key)}`);
  if (cache) {
    const r = await cache.match(req);
    if (r) {
      const body = (await r.json()) as { at: number; value: T };
      if (now - body.at < TTL_MS) { mem.set(key, body); return { value: body.value, hit: true }; }
    }
  }
  const value = await make();
  const entry = { at: now, value };
  mem.set(key, entry);
  if (cache) {
    await cache.put(req, new Response(JSON.stringify(entry), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${TTL_MS / 1000}` },
    }));
  }
  return { value, hit: false };
}
export function clearMemCache() { mem.clear(); }

export function validateQuote(b: unknown): { ok: true; value: QuoteInput } | { ok: false; error: string } {
  if (!b || typeof b !== 'object') return { ok: false, error: '请求体必须是 JSON 对象' };
  const o = b as Record<string, unknown>;
  if (typeof o.refId !== 'string' || !findRefById(o.refId)) return { ok: false, error: '型号不在支持列表里' };
  const price = Number(o.shopPriceJpy);
  if (!Number.isFinite(price) || price < 1000 || price > 200_000_000) return { ok: false, error: '店铺价格须在 1,000 到 200,000,000 日元之间' };
  if (!PROVINCES.includes(o.province as Province)) return { ok: false, error: '省份代码无效' };
  if (!TRIPS.includes(o.trip as TripLength)) return { ok: false, error: '行程时长无效' };
  return { ok: true, value: { refId: o.refId, shopPriceJpy: Math.round(price), province: o.province as Province, trip: o.trip as TripLength, claimJpRefund: o.claimJpRefund === true } };
}

const json = (data: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });

export interface Deps { fx?: () => Promise<FxTable>; band?: (refId: string, fx: FxTable) => Promise<MarketBand> }

export async function handleApi(req: Request, env: ApiEnv, deps: Deps = {}): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname === '/v1/refs' && req.method === 'GET') {
    return json({ refs: PROBE_REFS.map(r => ({ id: refId(r), brand: r.brand, family: r.family, ref: r.ref })) }, 200, { 'Cache-Control': 'public, max-age=3600' });
  }
  if (url.pathname === '/v1/quote') {
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, { Allow: 'POST' });
    let body: unknown;
    try { body = await req.json(); } catch { return json({ error: '请求体不是有效 JSON' }, 400); }
    const v = validateQuote(body);
    if (!v.ok) return json({ error: v.error }, 400);
    if (!deps.band && (!env.EBAY_CLIENT_ID || !env.EBAY_CLIENT_SECRET)) return json({ error: '服务器还没配置 eBay 密钥' }, 503);
    const creds: EbayCreds = { clientId: env.EBAY_CLIENT_ID ?? '', clientSecret: env.EBAY_CLIENT_SECRET ?? '' };
    try {
      const fx = (await cached('fx:ecb', deps.fx ?? fetchEcbDaily)).value;
      const ref = findRefById(v.value.refId)!;
      let b: { value: MarketBand; hit: boolean };
      try {
        b = await cached(`band:v1:${v.value.refId}`, async () => {
          const band = deps.band ? await deps.band(v.value.refId, fx) : await marketBand(ref, creds, fx);
          // Do not cache an outage: throw so the next request retries eBay.
          if (band.total === 0 && band.errors.length) throw new UpstreamError(band.errors);
          return band;
        });
      } catch (e) {
        if (e instanceof UpstreamError) return json({ error: 'eBay 暂时查询失败，请稍后再试', detail: e.errors }, 502);
        throw e;
      }
      const q = buildQuote(b.value, v.value, fx);
      return json({ ...q, cacheHit: b.hit });
    } catch (e) {
      return json({ error: '计算失败', detail: String(e).slice(0, 200) }, 500);
    }
  }
  return json({ error: 'Not found' }, 404);
}
class UpstreamError extends Error { constructor(public errors: string[]) { super('upstream'); } }
