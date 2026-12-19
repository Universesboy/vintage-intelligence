/**
 * Rough market price for any watch that is not in the supported-reference list.
 * eBay asking prices (Browse API), US + CA sites, wristwatch category, pre-owned first.
 * This is NOT an exact-reference band: titles are only checked for the brand and filtered for
 * parts/homages, so the UI must label it as "相近挂牌价，未逐条核实同款".
 * Same eBay rules as quote.ts: callers cache ≤ 6 h, nothing is persisted.
 */
import { ebaySearch, type EbayCreds, type EbaySearchOpts, type PriceObservation } from '../connectors/ebay';
import { isExcludedTitle, normalize, priceStats } from '../match/classify';
import { convert, type FxTable } from '../fx/ecb';
import { WRISTWATCH_CATEGORY, type Listing } from './quote';

export const ROUGH_MARKETS = ['EBAY_US', 'EBAY_CA'] as const;
export const USED = 3000;

export const ASK_CURRENCIES = ['CAD', 'USD', 'JPY', 'EUR', 'GBP', 'CNY', 'HKD', 'AUD'] as const;
export interface MarketContext { confidence: 'high' | 'medium' | 'low'; sourcedRisk: boolean }
export interface MarketInput { brand: string; query: string; ask?: { amount: number; currency: string }; context?: MarketContext }
export interface RoughMarket {
  q: string;
  fetchedAt: string;
  fxDate: string;
  n: number;
  dropped: number;
  p25?: number; median?: number; p75?: number;
  /** false when too few pre-owned listings and new ones were included. */
  usedOnly: boolean;
  listings: Listing[];
  errors: string[];
}

const SAFE = /^[\p{L}\p{N} .&'\-\/]+$/u;
export function validateMarket(b: unknown): { ok: true; value: MarketInput } | { ok: false; error: string } {
  const o = (b && typeof b === 'object' ? b : {}) as Record<string, unknown>;
  const brand = typeof o.brand === 'string' ? o.brand.trim() : '';
  const query = typeof o.query === 'string' ? o.query.trim() : '';
  if (!brand || brand.length > 40 || !SAFE.test(brand)) return { ok: false, error: '品牌无效' };
  if (query.length > 80 || (query && !SAFE.test(query))) return { ok: false, error: '型号或系列无效' };
  let ask: MarketInput['ask'];
  if (o.ask != null) {
    const a = o.ask as Record<string, unknown>;
    const amount = Number(a?.amount), currency = String(a?.currency ?? '');
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) return { ok: false, error: '报价无效' };
    if (!(ASK_CURRENCIES as readonly string[]).includes(currency)) return { ok: false, error: '不支持这个币种' };
    ask = { amount, currency };
  }
  const c = (o.context && typeof o.context === 'object' ? o.context : {}) as Record<string, unknown>;
  const confidence = c.confidence === 'high' || c.confidence === 'medium' ? c.confidence : 'low';
  return { ok: true, value: { brand, query, ask, context: { confidence, sourcedRisk: c.sourcedRisk === true } } };
}

const squash = (s: string) => normalize(s).replace(/[^A-Z0-9぀-ヿ一-鿿]/g, '');

/** Title must name the brand (spacing/case-insensitive) and not be a part or homage. */
export function keepTitle(title: string, brand: string): boolean {
  return squash(title).includes(squash(brand)) && !isExcludedTitle(title);
}

/** Search text: brand once, then the model/collection (the query may already start with the brand). */
export function marketQueryText(brand: string, query: string): string {
  const q = query.trim();
  return squash(q).startsWith(squash(brand)) && q ? q : `${brand} ${q}`.trim();
}

type Search = (c: EbayCreds, o: EbaySearchOpts) => Promise<{ total: number; items: PriceObservation[] }>;

export async function roughMarket(i: MarketInput, creds: EbayCreds, fx: FxTable, search: Search = ebaySearch): Promise<RoughMarket> {
  const q = marketQueryText(i.brand, i.query);
  const run = async (conditionIds?: number[]) => {
    const results = await Promise.allSettled(ROUGH_MARKETS.map(m =>
      search(creds, { q, marketplace: m, categoryId: WRISTWATCH_CATEGORY, limit: 100, conditionIds })));
    const seen = new Set<string>();
    const kept: Listing[] = [];
    const errors: string[] = [];
    results.forEach((r, k) => {
      if (r.status === 'rejected') { errors.push(`${ROUGH_MARKETS[k]}: ${String(r.reason).slice(0, 120)}`); return; }
      for (const o of r.value.items) {
        if (seen.has(o.itemId) || !keepTitle(o.title, i.brand)) continue;
        seen.add(o.itemId);
        let cad: number;
        try { cad = convert(o.amount, o.currency, 'CAD', fx); } catch { continue; }
        kept.push({ title: o.title, url: o.url, marketplace: o.marketplace, amount: o.amount, currency: o.currency, cad, condition: o.condition });
      }
    });
    return { kept, errors };
  };
  let usedOnly = true;
  let { kept, errors } = await run([USED]);
  if (kept.length < 5) { usedOnly = false; ({ kept, errors } = await run()); }
  const st = priceStats(kept.map(l => l.cad));
  const sorted = [...kept].sort((a, b) => a.cad - b.cad);
  // Show listings around the middle of the band, not the cheapest outliers.
  const mid = st.median ?? 0;
  const shown = sorted.filter(l => l.cad >= mid * 0.3).sort((a, b) => Math.abs(a.cad - mid) - Math.abs(b.cad - mid)).slice(0, 5).sort((a, b) => a.cad - b.cad);
  return { q, fetchedAt: new Date().toISOString(), fxDate: fx.date, n: st.n, dropped: st.dropped, p25: st.p25, median: st.median, p75: st.p75, usedOnly, listings: shown, errors };
}
