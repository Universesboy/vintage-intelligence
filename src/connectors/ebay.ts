/**
 * eBay Browse API connector (asking prices only — Browse does not return sold data).
 * Docs: https://developer.ebay.com/api-docs/buy/browse/resources/item_summary/methods/search
 * Limits: 5,000 calls/day default (https://developer.ebay.com/develop/api/buy/api_call_limits).
 * Uses plain fetch so the same module runs in Node (probe) and Cloudflare Workers (app).
 */
export interface PriceObservation {
  source: 'ebay' | 'rakuten' | 'yahoo_shopping';
  marketplace: string;
  siteCountry: string | null;
  itemId: string;
  title: string;
  url: string;
  priceType: 'asking';
  amount: number;
  currency: string;
  condition: string | null;
  buyingOptions: string[];
  listedAt: string | null;
  fetchedAt: string;
}

export interface EbayCreds { clientId: string; clientSecret: string; env?: 'production' | 'sandbox' }

const host = (env: EbayCreds['env']) => (env === 'sandbox' ? 'https://api.sandbox.ebay.com' : 'https://api.ebay.com');

/** Client-credentials token, scope api_scope. Tokens last ~2h; cached in memory. */
let cached: { token: string; exp: number } | null = null;
export async function ebayToken(c: EbayCreds): Promise<string> {
  if (cached && cached.exp > Date.now() + 60_000) return cached.token;
  const basic = btoa(`${c.clientId}:${c.clientSecret}`);
  const res = await fetch(`${host(c.env)}/identity/v1/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'https://api.ebay.com/oauth/api_scope' }),
  });
  if (!res.ok) throw new Error(`eBay token ${res.status}: ${await res.text()}`);
  const j = (await res.json()) as { access_token: string; expires_in: number };
  cached = { token: j.access_token, exp: Date.now() + j.expires_in * 1000 };
  return j.access_token;
}

export interface EbaySearchOpts {
  q: string;
  marketplace: string;        // EBAY_US, EBAY_GB, EBAY_DE, EBAY_AU, EBAY_CA ...
  categoryId?: string;        // Wristwatches category; verified at runtime via taxonomy in the probe
  limit?: number;             // 1..200
  includeAuctions?: boolean;  // default Browse returns FIXED_PRICE only
  /** eBay condition ids, e.g. [3000] = Used / Pre-owned. https://developer.ebay.com/api-docs/buy/static/ref-buy-browse-filters.html */
  conditionIds?: number[];
}

export async function ebaySearch(c: EbayCreds, o: EbaySearchOpts): Promise<{ total: number; items: PriceObservation[] }> {
  const token = await ebayToken(c);
  const p = new URLSearchParams({ q: o.q, limit: String(o.limit ?? 200) });
  if (o.categoryId) p.set('category_ids', o.categoryId);
  const filters: string[] = [];
  if (o.includeAuctions) filters.push('buyingOptions:{AUCTION|FIXED_PRICE|BEST_OFFER}');
  if (o.conditionIds?.length) filters.push(`conditionIds:{${o.conditionIds.join('|')}}`);
  if (filters.length) p.set('filter', filters.join(','));
  const res = await fetch(`${host(c.env)}/buy/browse/v1/item_summary/search?${p}`, {
    headers: { Authorization: `Bearer ${token}`, 'X-EBAY-C-MARKETPLACE-ID': o.marketplace },
  });
  if (!res.ok) throw new Error(`eBay search ${o.marketplace} ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const j = (await res.json()) as {
    total?: number;
    itemSummaries?: Array<{
      itemId: string; title: string; itemWebUrl: string;
      price?: { value: string; currency: string };
      currentBidPrice?: { value: string; currency: string };
      condition?: string; buyingOptions?: string[]; itemCreationDate?: string;
      itemLocation?: { country?: string };
    }>;
  };
  const fetchedAt = new Date().toISOString();
  const items: PriceObservation[] = [];
  for (const it of j.itemSummaries ?? []) {
    const pr = it.price ?? it.currentBidPrice;
    if (!pr) continue;
    items.push({
      source: 'ebay', marketplace: o.marketplace, siteCountry: it.itemLocation?.country ?? null,
      itemId: it.itemId, title: it.title, url: it.itemWebUrl, priceType: 'asking',
      amount: Number(pr.value), currency: pr.currency, condition: it.condition ?? null,
      buyingOptions: it.buyingOptions ?? [], listedAt: it.itemCreationDate ?? null, fetchedAt,
    });
  }
  return { total: j.total ?? items.length, items };
}

/** Taxonomy lookup so the wristwatch category id is not hard-coded blindly. */
export async function ebayCategorySuggest(c: EbayCreds, marketplaceTreeId: string, q: string) {
  const token = await ebayToken(c);
  const res = await fetch(
    `${host(c.env)}/commerce/taxonomy/v1/category_tree/${marketplaceTreeId}/get_category_suggestions?q=${encodeURIComponent(q)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw new Error(`eBay taxonomy ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const j = (await res.json()) as { categorySuggestions?: Array<{ category: { categoryId: string; categoryName: string } }> };
  return (j.categorySuggestions ?? []).map(s => s.category);
}
