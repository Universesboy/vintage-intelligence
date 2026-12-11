/**
 * One quick-result computation: live eBay asking prices for the reference (5 sites),
 * exact-match price band in CAD, landed cost to Canada, and the buying call.
 * eBay API License §8.1: displayed listing data must be ≤ 6 h old, so callers cache ≤ 6 h
 * and nothing here is persisted.
 */
import { ebaySearch, type EbayCreds, type PriceObservation } from '../connectors/ebay';
import { classify, priceStats, quantile } from '../match/classify';
import { PROBE_REFS, type ProbeRef } from '../kb/probe-references';
import { convert, type FxTable } from '../fx/ecb';
import { landedCost, type Province, type TripLength, type LandedResult } from '../cost/landed';
import { verdict, type Verdict } from './verdict';

export const EBAY_MARKETS = ['EBAY_US', 'EBAY_GB', 'EBAY_DE', 'EBAY_AU', 'EBAY_CA'] as const;
/** Wristwatches, verified via eBay Taxonomy in the 2026-12-11 probe. */
export const WRISTWATCH_CATEGORY = '31387';

export const ORIGIN: Record<ProbeRef['brand'], string> = { Rolex: 'CH', Omega: 'CH', Seiko: 'JP', 'Grand Seiko': 'JP' };

export interface Listing { title: string; url: string; marketplace: string; amount: number; currency: string; cad: number; condition: string | null }

export interface MarketBand {
  ref: ProbeRef;
  fetchedAt: string;
  fxDate: string;
  total: number;
  exactCount: number;
  dropped: number;
  nearCount: number;
  similarCount: number;
  p25?: number; median?: number; p75?: number;
  /** Exact matches shown to the user with links, cheapest first (max 8). */
  listings: Listing[];
  errors: string[];
}

export async function marketBand(ref: ProbeRef, creds: EbayCreds, fx: FxTable): Promise<MarketBand> {
  const family = PROBE_REFS.filter(r => r.family === ref.family);
  const results = await Promise.allSettled(EBAY_MARKETS.map(m =>
    ebaySearch(creds, { q: `${ref.brand} ${ref.ref}`, marketplace: m, categoryId: WRISTWATCH_CATEGORY, includeAuctions: false })));
  const seen = new Set<string>();
  const exact: Listing[] = [];
  let near = 0, similar = 0, total = 0;
  const errors: string[] = [];
  results.forEach((r, i) => {
    if (r.status === 'rejected') { errors.push(`${EBAY_MARKETS[i]}: ${String(r.reason).slice(0, 120)}`); return; }
    for (const o of r.value.items as PriceObservation[]) {
      if (seen.has(o.itemId)) continue;
      seen.add(o.itemId);
      total++;
      const c = classify(o.title, ref, family);
      if (c.level === 'near') near++;
      else if (c.level === 'similar') similar++;
      else if (c.level === 'exact') {
        let cad: number;
        try { cad = convert(o.amount, o.currency, 'CAD', fx); } catch { continue; }
        exact.push({ title: o.title, url: o.url, marketplace: o.marketplace, amount: o.amount, currency: o.currency, cad, condition: o.condition });
      }
    }
  });
  const st = priceStats(exact.map(l => l.cad));
  return {
    ref, fetchedAt: new Date().toISOString(), fxDate: fx.date, total,
    exactCount: st.n, dropped: st.dropped, nearCount: near, similarCount: similar,
    p25: st.p25, median: st.median, p75: st.p75,
    listings: shownListings(exact),
    errors,
  };
}

/** Same 30%-of-median floor as priceStats, so the links shown are the listings the band was built from. */
export function shownListings(exact: Listing[], max = 8): Listing[] {
  if (!exact.length) return [];
  const sorted = [...exact].sort((a, b) => a.cad - b.cad);
  const med0 = quantile(sorted.map(l => l.cad), 0.5);
  return sorted.filter(l => l.cad >= med0 * 0.3).slice(0, max);
}

export function refId(r: ProbeRef): string { return `${r.brand}-${r.ref}`.toLowerCase().replace(/[^a-z0-9.]+/g, '-'); }
export function findRefById(id: string): ProbeRef | undefined { return PROBE_REFS.find(r => refId(r) === id); }

export interface QuoteInput { refId: string; shopPriceJpy: number; province: Province; trip: TripLength; claimJpRefund: boolean }

export interface Quote { band: MarketBand; landed: LandedResult; verdict: Verdict; originality: 'unchecked' }

export function buildQuote(band: MarketBand, i: QuoteInput, fx: FxTable): Quote {
  const landed = landedCost({ shopPriceJpyInclTax: i.shopPriceJpy, originCountry: ORIGIN[band.ref.brand], province: i.province, trip: i.trip, claimJpRefund: i.claimJpRefund }, fx);
  const v = verdict({ exactCount: band.exactCount, p25: band.p25, median: band.median, p75: band.p75, landedCad: landed.totalPreferentialCad, originality: 'unchecked' });
  return { band, landed, verdict: v, originality: 'unchecked' };
}
