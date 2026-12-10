/**
 * Yahoo!ショッピング 商品検索 API v3 (asking prices; condition=used for second-hand).
 * Docs: https://developer.yahoo.co.jp/webapi/shopping/v3/itemsearch.html
 * ~1 query/second; start + results <= 1000; HTTP 429 when over the limit.
 * Client ID from https://e.developer.yahoo.co.jp/dashboard/
 */
import type { PriceObservation } from './ebay';

const ENDPOINT = 'https://shopping.yahooapis.jp/ShoppingWebService/V3/itemSearch';

interface YahooHit { name: string; price: number; url: string; code: string; condition?: string; seller?: { name?: string } }

export function mapYahooHits(hits: YahooHit[], fetchedAt: string): PriceObservation[] {
  return hits.map(h => ({
    source: 'yahoo_shopping' as const, marketplace: 'YAHOO_SHOPPING_JP', siteCountry: 'JP',
    itemId: h.code, title: h.name, url: h.url, priceType: 'asking' as const,
    amount: Number(h.price), currency: 'JPY', condition: h.condition ?? null,
    buyingOptions: ['FIXED_PRICE'], listedAt: null, fetchedAt,
  }));
}

export async function yahooShoppingSearch(
  appId: string,
  o: { query: string; start?: number; results?: number; usedOnly?: boolean },
): Promise<{ total: number; items: PriceObservation[] }> {
  const results = Math.min(o.results ?? 50, 1000 - (o.start ?? 1) + 1);
  const p = new URLSearchParams({ appid: appId, query: o.query, results: String(results), start: String(o.start ?? 1) });
  if (o.usedOnly !== false) p.set('condition', 'used');
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${ENDPOINT}?${p}`);
    if (res.status === 429) { await new Promise(r => setTimeout(r, 1500 * (attempt + 1))); continue; }
    if (!res.ok) throw new Error(`Yahoo Shopping ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const j = (await res.json()) as { totalResultsAvailable?: number; hits?: YahooHit[] };
    return { total: j.totalResultsAvailable ?? 0, items: mapYahooHits(j.hits ?? [], new Date().toISOString()) };
  }
  throw new Error('Yahoo Shopping: still rate-limited after retries');
}
