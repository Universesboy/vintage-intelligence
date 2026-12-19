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
import { analyse, crossCheck, PARTS, parseModelOutput, type Part } from '../vision/identify';
import { callAnthropic, callWorkersAi, WAI_MODELS, CROSS_CHECK_MODEL, type AiBinding, type Photo, type VisionCall } from '../vision/providers';
import { roughMarket, validateMarket, type RoughMarket, type MarketInput } from './market';
import { ITEM_PROMPT, ITEM_SUBJECTS, analyseItem, parseItemOutput } from '../vision/item';
import { advise, findingsFor, tierFromVerdict, TIER_ZH } from './advice';
import { convert } from '../fx/ecb';
import { buildQuote, marketBand, refId, findRefById, type MarketBand, type QuoteInput } from './quote';

export const TTL_MS = 6 * 3600 * 1000;
const PROVINCES = ['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'] as const;
const TRIPS = ['under_24h', '24_to_48h', '48h_plus'] as const;

export interface ApiEnv {
  EBAY_CLIENT_ID?: string; EBAY_CLIENT_SECRET?: string;
  AI?: AiBinding; VISION_PROVIDER?: string; VISION_MODEL?: string; VISION_CROSS_CHECK?: string; ANTHROPIC_API_KEY?: string;
}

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

export interface Deps { item?: (photos: Photo[]) => Promise<VisionCall>; fx?: () => Promise<FxTable>; band?: (refId: string, fx: FxTable) => Promise<MarketBand>; vision?: (photos: Photo[]) => Promise<VisionCall>; vision2?: (photos: Photo[]) => Promise<VisionCall>; market?: (i: MarketInput, fx: FxTable) => Promise<RoughMarket> }

export async function handleApi(req: Request, env: ApiEnv, deps: Deps = {}): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname === '/v1/refs' && req.method === 'GET') {
    return json({ refs: PROBE_REFS.map(r => ({ id: refId(r), brand: r.brand, family: r.family, ref: r.ref })) }, 200, { 'Cache-Control': 'public, max-age=3600' });
  }
  if (url.pathname === '/v1/identify') {
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, { Allow: 'POST' });
    if (!allow('id:' + ip(req), LIMITS.identify)) return json({ error: '识别次数太频繁，请 10 分钟后再试' }, 429);
    let body: unknown;
    try { body = await req.json(); } catch { return json({ error: '请求体不是有效 JSON' }, 400); }
    const v = validatePhotos(body);
    if (!v.ok) return json({ error: v.error }, 400);
    // 'auto' (default): Claude when its key is set, else the free Workers AI pair.
    const setting = (env.VISION_PROVIDER ?? 'auto').toLowerCase();
    const provider = setting === 'auto' ? (env.ANTHROPIC_API_KEY ? 'anthropic' : 'workers-ai') : setting;
    const asked = url.searchParams.get('model');
    const run = deps.vision ?? ((p: Photo[]) => {
      if (provider === 'anthropic') {
        if (!env.ANTHROPIC_API_KEY) throw new ConfigError('服务器还没配置 Claude 密钥');
        return callAnthropic(env.ANTHROPIC_API_KEY, p);
      }
      if (!env.AI) throw new ConfigError('服务器还没开通 Workers AI');
      const model = asked && WAI_MODELS[asked] ? asked : env.VISION_MODEL && WAI_MODELS[env.VISION_MODEL] ? env.VISION_MODEL : undefined;
      return callWorkersAi(env.AI, p, model);
    });
    // Workers AI default: a second, different model reads the same photos and the brand must agree.
    const second = deps.vision2 ?? (deps.vision || provider === 'anthropic' || asked || !env.AI || env.VISION_CROSS_CHECK === 'off'
      ? undefined : (p: Photo[]) => callWorkersAi(env.AI!, p, CROSS_CHECK_MODEL));
    const t0 = Date.now();
    let call: VisionCall;
    let call2: VisionCall | null = null;
    try {
      const [c1, c2] = await Promise.all([run(v.value), second ? second(v.value).catch(() => null) : Promise.resolve(null)]);
      call = c1; call2 = c2;
    } catch (e) {
      if (e instanceof ConfigError) return json({ error: e.message }, 503);
      console.error('identify upstream', String(e).slice(0, 300));
      return json({ error: '识别服务暂时不可用，请稍后再试' }, 502);
    }
    const parts = v.value.map(p => p.part);
    const out = parseModelOutput(call.text);
    const out2 = call2 ? parseModelOutput(call2.text) : null;
    if (!out && !out2) return json({ error: '没能读懂识别结果，请重拍一张更清楚的照片，或先手动选型号' }, 502);
    const r1 = out ? analyse(out, parts) : null, r2 = out2 ? analyse(out2, parts) : null;
    const result = r1 && r2 ? crossCheck(r1, r2) : (r1 ?? r2)!;
    if (call2) {
      const usd = call.usd !== null && call2.usd !== null ? call.usd + call2.usd : null;
      call = { ...call, model: `${call.model} + ${call2.model}`, usd, tokensIn: (call.tokensIn ?? 0) + (call2.tokensIn ?? 0), tokensOut: (call.tokensOut ?? 0) + (call2.tokensOut ?? 0) };
    }
    // Clothing, shoes, bags: a second, item-specific reading of the same photos.
    if (ITEM_SUBJECTS.includes(result.subject)) {
      const runItem = deps.item ?? ((p: Photo[]) => provider === 'anthropic' && env.ANTHROPIC_API_KEY
        ? callAnthropic(env.ANTHROPIC_API_KEY, p, ITEM_PROMPT)
        : env.AI ? callWorkersAi(env.AI, p, undefined, ITEM_PROMPT) : Promise.reject(new ConfigError('服务器还没开通识别服务')));
      try {
        const ic = await runItem(v.value);
        const io = parseItemOutput(ic.text);
        if (io) {
          const usd = call.usd !== null && ic.usd !== null ? call.usd + ic.usd : null;
          call = { ...call, usd, tokensIn: (call.tokensIn ?? 0) + (ic.tokensIn ?? 0), tokensOut: (call.tokensOut ?? 0) + (ic.tokensOut ?? 0) };
          const item = analyseItem({ ...io, subject: ITEM_SUBJECTS.includes(io.subject) ? io.subject : result.subject });
          return json({ result: item, meta: { provider: call.provider, model: call.model, ms: Date.now() - t0, tokensIn: call.tokensIn, tokensOut: call.tokensOut, usd: call.usd } });
        }
      } catch (e) { console.error('item stage', String(e).slice(0, 300)); }
    }
    return json({ result: { ...result, findings: findingsFor(result) }, meta: { provider: call.provider, model: call.model, ms: Date.now() - t0, tokensIn: call.tokensIn, tokensOut: call.tokensOut, usd: call.usd } });
  }
  if (url.pathname === '/v1/market') {
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, { Allow: 'POST' });
    if (!allow('mk:' + ip(req), LIMITS.market)) return json({ error: '查询太频繁，请 10 分钟后再试' }, 429);
    let body: unknown;
    try { body = await req.json(); } catch { return json({ error: '请求体不是有效 JSON' }, 400); }
    const v = validateMarket(body);
    if (!v.ok) return json({ error: v.error }, 400);
    if (!deps.market && (!env.EBAY_CLIENT_ID || !env.EBAY_CLIENT_SECRET)) return json({ error: '服务器还没配置 eBay 密钥' }, 503);
    const creds: EbayCreds = { clientId: env.EBAY_CLIENT_ID ?? '', clientSecret: env.EBAY_CLIENT_SECRET ?? '' };
    try {
      const fx = (await cached('fx:ecb', deps.fx ?? fetchEcbDaily)).value;
      const key = `market:v2:${[v.value.kind, v.value.brand, v.value.query, v.value.line ?? ''].join('|').toLowerCase()}`;
      const m = await cached(key, async () => {
        const r = deps.market ? await deps.market(v.value, fx) : await roughMarket(v.value, creds, fx);
        if (r.n === 0 && r.errors.length) throw new UpstreamError(r.errors);
        return r;
      });
      const ctx = v.value.context ?? { confidence: 'low' as const, sourcedRisk: false };
      let askCad: number | null = null;
      if (v.value.ask) { try { askCad = Math.round(convert(v.value.ask.amount, v.value.ask.currency, 'CAD', fx)); } catch { return json({ error: '不支持这个币种' }, 400); } }
      const advice = advise({ askCad, band: m.value, exact: m.value.exact === true, confidence: ctx.confidence, sourcedRisk: ctx.sourcedRisk, kind: v.value.kind });
      return json({ ...m.value, errors: m.value.errors.length, cacheHit: m.hit, advice });
    } catch (e) {
      if (e instanceof UpstreamError) { console.error('market upstream', e.errors); return json({ error: 'eBay 暂时查询失败，请稍后再试' }, 502); }
      console.error('market', String(e).slice(0, 300));
      return json({ error: '查询失败，请稍后再试' }, 500);
    }
  }
  if (url.pathname === '/v1/quote') {
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, { Allow: 'POST' });
    if (!allow('qt:' + ip(req), LIMITS.quote)) return json({ error: '查询太频繁，请 10 分钟后再试' }, 429);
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
        if (e instanceof UpstreamError) { console.error('quote upstream', e.errors); return json({ error: 'eBay 暂时查询失败，请稍后再试' }, 502); }
        throw e;
      }
      const q = buildQuote(b.value, v.value, fx);
      const tier = tierFromVerdict(q.verdict);
      return json({ ...q, band: { ...q.band, errors: q.band.errors.length }, cacheHit: b.hit, advice: { tier, label: TIER_ZH[tier] } });
    } catch (e) {
      console.error('quote', String(e).slice(0, 300));
      return json({ error: '计算失败，请稍后再试' }, 500);
    }
  }
  return json({ error: 'Not found' }, 404);
}
class ConfigError extends Error {}

export const MAX_PHOTOS = 4;
/** ~1.5 MB of JPEG as base64. The page compresses to a 1568 px long edge before upload. */
export const MAX_B64 = 2_100_000;
export function validatePhotos(b: unknown): { ok: true; value: Photo[] } | { ok: false; error: string } {
  const photos = (b as { photos?: unknown })?.photos;
  if (!Array.isArray(photos) || photos.length === 0) return { ok: false, error: '至少需要一张照片' };
  if (photos.length > MAX_PHOTOS) return { ok: false, error: `最多 ${MAX_PHOTOS} 张照片` };
  const out: Photo[] = [];
  for (const p of photos as Array<Record<string, unknown>>) {
    if (!p || typeof p !== 'object') return { ok: false, error: '照片格式不对' };
    const part = (p.part ?? 'other') as Part;
    if (!PARTS.includes(part)) return { ok: false, error: '照片部位无效' };
    const m = typeof p.dataUrl === 'string' ? /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(p.dataUrl) : null;
    if (!m) return { ok: false, error: '照片格式不对，只支持 JPEG、PNG、WebP' };
    if (m[2]!.length > MAX_B64) return { ok: false, error: '照片太大，请重新拍或压缩后再传' };
    out.push({ part, mime: m[1] as Photo['mime'], base64: m[2]! });
  }
  return { ok: true, value: out };
}

/**
 * Per-isolate sliding-window limiter, per IP and route, 10-minute window. Coarse (each isolate
 * counts on its own) but it caps runaway loops and protects the eBay daily call quota.
 */
export const LIMITS = { identify: 12, market: 40, quote: 40 } as const;
const ip = (req: Request) => req.headers.get('CF-Connecting-IP') ?? 'local';
const hits = new Map<string, number[]>();
export function allow(key: string, limit: number = LIMITS.identify, now = Date.now()): boolean {
  const win = 10 * 60 * 1000;
  if (hits.size > 5000) hits.clear();
  const xs = (hits.get(key) ?? []).filter(t => now - t < win);
  if (xs.length >= limit) { hits.set(key, xs); return false; }
  xs.push(now); hits.set(key, xs); return true;
}
export function resetLimiter() { hits.clear(); }

class UpstreamError extends Error { constructor(public errors: string[]) { super('upstream'); } }
