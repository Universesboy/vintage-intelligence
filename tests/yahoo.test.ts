// Mapping test with a hand-written fixture shaped like the documented response.
import { describe, expect, it } from 'vitest';
import { mapYahooHits } from '../src/connectors/yahoo-shopping';
describe('mapYahooHits', () => {
  it('maps documented fields to asking-price observations', () => {
    const [o] = mapYahooHits([{ name: 'ロレックス サブマリーナ 5513', price: 2_480_000, url: 'https://store.shopping.yahoo.co.jp/x/1.html', code: 'x_1', condition: 'used', seller: { name: 'x' } }], '2026-12-10T00:00:00Z');
    expect(o).toMatchObject({ source: 'yahoo_shopping', priceType: 'asking', amount: 2_480_000, currency: 'JPY', condition: 'used', itemId: 'x_1' });
  });
});
