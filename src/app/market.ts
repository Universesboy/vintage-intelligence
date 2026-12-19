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

/** Five eBay sites for a global comparison. eBay has no Japan site; that is said in the UI. */
export const ROUGH_MARKETS = ['EBAY_US', 'EBAY_CA', 'EBAY_GB', 'EBAY_DE', 'EBAY_AU'] as const;
export const USED = 3000;
/** eBay "Clothing, Shoes & Accessories" (pages.ebay.com category list, checked 2026-12-19). One category per Browse request. */
export const CSA_CATEGORY = '11450';

export const ASK_CURRENCIES = ['CAD', 'USD', 'JPY', 'EUR', 'GBP', 'CNY', 'HKD', 'AUD'] as const;
export interface MarketContext { confidence: 'high' | 'medium' | 'low'; sourcedRisk: boolean }
export interface MarketInput { brand: string; query: string; kind?: 'watch' | 'item'; line?: string; ask?: { amount: number; currency: string }; context?: MarketContext }
export interface MarketSite { marketplace: string; n: number; median?: number }
export interface RoughMarket {
  q: string;
  fetchedAt: string;
  fxDate: string;
  n: number;
  dropped: number;
  p25?: number; median?: number; p75?: number;
  /** false when too few pre-owned listings and new ones were included. */
  usedOnly: boolean;
  /** true when the band is built only from titles that name the model/line ("same item"). */
  exact: boolean;
  exactN: number;
  similarN: number;
  bySite: MarketSite[];
  listings: (Listing & { same: boolean })[];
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
  const kind = o.kind === 'item' ? 'item' : 'watch';
  const line = typeof o.line === 'string' && o.line.trim() && o.line.length <= 60 && SAFE.test(o.line.trim()) ? o.line.trim() : undefined;
  const c = (o.context && typeof o.context === 'object' ? o.context : {}) as Record<string, unknown>;
  const confidence = c.confidence === 'high' || c.confidence === 'medium' ? c.confidence : 'low';
  return { ok: true, value: { brand, query, kind, line, ask, context: { confidence, sourcedRisk: c.sourcedRisk === true } } };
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

/** A title is the "same item" when it names every significant token of the model/line. */
export function sameItem(title: string, line: string | undefined): boolean {
  if (!line) return false;
  const t = squash(title);
  // A reference number: match it whole, also without a trailing ".00"-style suffix (2225.80.00 → 2225.80).
  if (/\d/.test(line) && !/\s/.test(line.trim())) {
    const full = squash(line), short = squash(line.replace(/[.\-]0+$/, ''));
    return (full.length >= 4 && t.includes(full)) || (short.length >= 4 && t.includes(short));
  }
  const toks = normalize(line).split(/[^A-Z0-9぀-ヿ一-鿿]+/).filter(x => x.length >= 2);
  return toks.length > 0 && toks.every(x => t.includes(x));
}

export async function roughMarket(i: MarketInput, creds: EbayCreds, fx: FxTable, search: Search = ebaySearch): Promise<RoughMarket> {
  const q = marketQueryText(i.brand, i.query);
  const categoryId = i.kind === 'item' ? CSA_CATEGORY : WRISTWATCH_CATEGORY;
  const run = async (conditionIds?: number[]) => {
    const results = await Promise.allSettled(ROUGH_MARKETS.map(m =>
      search(creds, { q, marketplace: m, categoryId, limit: 100, conditionIds })));
    const seen = new Set<string>();
    const kept: (Listing & { same: boolean })[] = [];
    const errors: string[] = [];
    results.forEach((r, k) => {
      if (r.status === 'rejected') { errors.push(`${ROUGH_MARKETS[k]}: ${String(r.reason).slice(0, 120)}`); return; }
      for (const o of r.value.items) {
        if (seen.has(o.itemId) || !keepTitle(o.title, i.brand)) continue;
        seen.add(o.itemId);
        let cad: number;
        try { cad = convert(o.amount, o.currency, 'CAD', fx); } catch { continue; }
        kept.push({ title: o.title, url: o.url, marketplace: o.marketplace, amount: o.amount, currency: o.currency, cad, condition: o.condition, same: sameItem(o.title, i.line) });
      }
    });
    return { kept, errors };
  };
  let usedOnly = true;
  let { kept, errors } = await run([USED]);
  if (kept.length < 5) { usedOnly = false; ({ kept, errors } = await run()); }
  return summarise(q, kept, errors, usedOnly, fx);
}

/** Band from same-item titles when there are enough (≥4), else from all similar listings. */
export function summarise(q: string, kept: (Listing & { same: boolean })[], errors: string[], usedOnly: boolean, fx: FxTable): RoughMarket {
  const sameL = kept.filter(l => l.same);
  const exact = sameL.length >= 4;
  const pool = exact ? sameL : kept;
  const st = priceStats(pool.map(l => l.cad));
  const bySite: MarketSite[] = ROUGH_MARKETS.map(m => {
    const s = priceStats(pool.filter(l => l.marketplace === m).map(l => l.cad));
    return { marketplace: m, n: s.n, median: s.median };
  }).filter(s => s.n > 0);
  const mid = st.median ?? 0;
  const shown = [...pool].filter(l => l.cad >= mid * 0.3).sort((a, b) => Math.abs(a.cad - mid) - Math.abs(b.cad - mid)).slice(0, 6).sort((a, b) => a.cad - b.cad);
  return { q, fetchedAt: new Date().toISOString(), fxDate: fx.date, n: st.n, dropped: st.dropped, p25: st.p25, median: st.median, p75: st.p75, usedOnly, exact, exactN: sameL.length, similarN: kept.length - sameL.length, bySite, listings: shown, errors };
}
