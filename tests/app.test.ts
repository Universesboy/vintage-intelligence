import { describe, it, expect, beforeEach } from 'vitest';
import { verdict } from '../src/app/verdict';
import { shownListings, refId, findRefById, type MarketBand, type Listing } from '../src/app/quote';
import { handleApi, validateQuote, clearMemCache, cached, TTL_MS } from '../src/app/api';
import { PROBE_REFS } from '../src/kb/probe-references';
import type { FxTable } from '../src/fx/ecb';

// Fixed ECB-style table for tests only (never used in a user path).
const fx: FxTable = { date: '2026-12-10', source: 'ECB', perEur: { EUR: 1, JPY: 170, CAD: 1.6, USD: 1.1, GBP: 0.85, AUD: 1.7 } };
const ref = PROBE_REFS.find(r => r.ref === '16610')!;
const band = (over: Partial<MarketBand> = {}): MarketBand => ({
  ref, fetchedAt: '2026-12-11T00:00:00Z', fxDate: fx.date, total: 40, exactCount: 20, dropped: 1, nearCount: 3, similarCount: 5,
  p25: 12000, median: 14700, p75: 17000, listings: [], errors: [], ...over,
});
const post = (body: unknown) => new Request('https://x/v1/quote', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const good = { refId: 'rolex-16610', shopPriceJpy: 1_500_000, province: 'YT', trip: '48h_plus', claimJpRefund: true };

describe('verdict', () => {
  const base = { exactCount: 20, p25: 100, median: 200, p75: 300, originality: 'unchecked' as const };
  it('core doubt → AVOID', () => expect(verdict({ ...base, landedCad: 50, originality: 'core_doubt' }).call).toBe('AVOID'));
  it('thin sample → WAIT', () => expect(verdict({ ...base, exactCount: 4, landedCad: 50 }).call).toBe('WAIT'));
  it('above P75 → WAIT', () => expect(verdict({ ...base, landedCad: 301 })).toMatchObject({ call: 'WAIT', position: 'above_p75' }));
  it('median–P75 → NEGOTIATE', () => expect(verdict({ ...base, landedCad: 250 })).toMatchObject({ call: 'NEGOTIATE', position: 'median_p75' }));
  it('cheap but unchecked → NEGOTIATE, never BUY', () => expect(verdict({ ...base, landedCad: 90 })).toMatchObject({ call: 'NEGOTIATE', position: 'below_p25' }));
  it('cheap and checked → BUY', () => expect(verdict({ ...base, landedCad: 150, originality: 'no_issues' })).toMatchObject({ call: 'BUY', position: 'p25_median' }));
});

describe('quote helpers', () => {
  it('ref ids are unique and round-trip', () => {
    const ids = PROBE_REFS.map(refId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of PROBE_REFS) expect(findRefById(refId(r))).toBe(r);
  });
  it('shown listings drop sub-30% outliers and sort cheapest first', () => {
    const l = (cad: number): Listing => ({ title: String(cad), url: 'u', marketplace: 'EBAY_US', amount: cad, currency: 'CAD', cad, condition: null });
    expect(shownListings([l(300), l(100), l(20), l(200)]).map(x => x.cad)).toEqual([100, 200, 300]);
  });
});

describe('validateQuote', () => {
  it('accepts a good body', () => expect(validateQuote(good).ok).toBe(true));
  it.each([
    [{ ...good, refId: 'rolex-99999' }],
    [{ ...good, shopPriceJpy: 10 }],
    [{ ...good, shopPriceJpy: 'abc' }],
    [{ ...good, province: 'XX' }],
    [{ ...good, trip: 'week' }],
    [null],
  ])('rejects %j', b => expect(validateQuote(b).ok).toBe(false));
});

describe('handleApi', () => {
  beforeEach(() => clearMemCache());
  it('lists refs', async () => {
    const r = await handleApi(new Request('https://x/v1/refs'), {});
    const j = (await r.json()) as { refs: { id: string }[] };
    expect(j.refs.length).toBe(PROBE_REFS.length);
  });
  it('503 without eBay keys', async () => {
    expect((await handleApi(post(good), {})).status).toBe(503);
  });
  it('400 on bad input', async () => {
    expect((await handleApi(post({ ...good, province: 'ZZ' }), {}, { fx: async () => fx, band: async () => band() })).status).toBe(400);
  });
  it('returns landed cost and verdict, and caches the band', async () => {
    let calls = 0;
    const deps = { fx: async () => fx, band: async () => { calls++; return band(); } };
    const r1 = await handleApi(post(good), {}, deps);
    expect(r1.status).toBe(200);
    const j = (await r1.json()) as { landed: { totalPreferentialCad: number }; verdict: { call: string }; cacheHit: boolean; originality: string };
    // 1,500,000 JPY /170*1.6 = 14,117.65 CAD shop price; refund and GST move it; Swiss origin → duty-free (SLT).
    expect(j.landed.totalPreferentialCad).toBeGreaterThan(10000);
    expect(j.landed.totalPreferentialCad).toBeLessThan(14117.66);
    expect(j.originality).toBe('unchecked');
    expect(['NEGOTIATE', 'WAIT']).toContain(j.verdict.call);
    expect(j.cacheHit).toBe(false);
    const r2 = await handleApi(post({ ...good, shopPriceJpy: 900_000 }), {}, deps);
    expect(((await r2.json()) as { cacheHit: boolean }).cacheHit).toBe(true);
    expect(calls).toBe(1);
  });
  it('does not cache an eBay outage', async () => {
    let calls = 0;
    const deps = { fx: async () => fx, band: async () => { calls++; return band({ total: 0, exactCount: 0, errors: ['EBAY_US: 500'] }); } };
    expect((await handleApi(post(good), {}, deps)).status).toBe(502);
    expect((await handleApi(post(good), {}, deps)).status).toBe(502);
    expect(calls).toBe(2);
  });
  it('cache expires after 6 h', async () => {
    let n = 0;
    const make = async () => ++n;
    await cached('k', make, 0);
    expect((await cached('k', make, TTL_MS - 1)).hit).toBe(true);
    expect((await cached('k', make, TTL_MS + 1)).hit).toBe(false);
  });
});
