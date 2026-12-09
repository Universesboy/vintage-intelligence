/**
 * Rakuten Ichiba Item Search API (version 2026-07-01).
 * Docs: https://webservice.rakuten.co.jp/documentation/ichiba-item-search
 * hits <= 30, page <= 100. No used/condition field in the API: condition is parsed from the title
 * ("中古" etc.) and treated as unknown when absent. Back off on 429.
 */
import type { PriceObservation } from './ebay';

/** referer: the new (2026) API requires a Referer header matching the site registered for the app. */
export interface RakutenCreds { applicationId: string; accessKey: string; referer?: string }

const ENDPOINT = 'https://openapi.rakuten.co.jp/ichibams/api/IchibaItem/Search/20260701';

export async function rakutenSearch(
  c: RakutenCreds,
  o: { keyword: string; page?: number; hits?: number; ngKeyword?: string; minPrice?: number },
): Promise<{ total: number; pageCount: number; items: PriceObservation[] }> {
  const p = new URLSearchParams({
    applicationId: c.applicationId,
    keyword: o.keyword,
    hits: String(o.hits ?? 30),
    page: String(o.page ?? 1),
    format: 'json',
  });
  if (o.ngKeyword) p.set('NGKeyword', o.ngKeyword);
  if (o.minPrice) p.set('minPrice', String(o.minPrice));
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${ENDPOINT}?${p}`, { headers: { accessKey: c.accessKey, ...(c.referer ? { Referer: c.referer } : {}) } });
    if (res.status === 429) {
      await new Promise(r => setTimeout(r, 2000 * (attempt + 1)));
      continue;
    }
    if (!res.ok) throw new Error(`Rakuten ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const j = (await res.json()) as {
      count?: number; pageCount?: number;
      Items?: Array<{ Item?: RakutenItem } & Partial<RakutenItem>>;
    };
    const fetchedAt = new Date().toISOString();
    const items: PriceObservation[] = (j.Items ?? []).map(w => (w.Item ?? (w as RakutenItem))).map(it => ({
      source: 'rakuten', marketplace: 'RAKUTEN_JP', siteCountry: 'JP',
      itemId: it.itemCode, title: it.itemName, url: it.itemUrl, priceType: 'asking',
      amount: Number(it.itemPrice), currency: 'JPY',
      condition: /中古|USED|ユーズド|ヴィンテージ|アンティーク/i.test(it.itemName) ? 'used' : null,
      buyingOptions: ['FIXED_PRICE'], listedAt: null, fetchedAt,
    }));
    return { total: j.count ?? items.length, pageCount: j.pageCount ?? 1, items };
  }
  throw new Error('Rakuten: still rate-limited after retries');
}

interface RakutenItem { itemCode: string; itemName: string; itemUrl: string; itemPrice: number | string; shopName?: string }
