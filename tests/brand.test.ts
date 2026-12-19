import { describe, it, expect } from 'vitest';
import { analyse, crossCheck, parseModelOutput, resolveBrand, type ModelOutput } from '../src/vision/identify';
import { keepTitle, roughMarket, validateMarket } from '../src/app/market';
import { handleApi, clearMemCache, resetLimiter } from '../src/app/api';
import type { PriceObservation } from '../src/connectors/ebay';

// Model outputs are hand-written shapes of what a vision model returns; they exercise the rule layer.
const empty: ModelOutput = { brand: null, candidates: [], era: null, engravings: [], features: [], quality: [] };

describe('regression 2026-12-11: Vivienne Westwood with a Seiko 7N43 movement (Colin, IMG_8427)', () => {
  // What the live model returned for Colin's photos: brand taken from the case-back code.
  const asSeenLive: ModelOutput = {
    ...empty, brand: 'Seiko', era: { from: 2000, to: 2010 },
    candidates: [{ ref: '7N43-0A11', reason: 'Seiko 7N43-0A11 visible on caseback' }],
    engravings: [{ photo: 3, where: 'caseback', text: '7N43-0A11' }],
  };
  it('old-shape output (no brand evidence) no longer gives Seiko with high confidence', () => {
    const r = analyse(asSeenLive);
    expect(r.brand).toBeNull();
    expect(r.confidence).toBe('low');
    expect(r.movement).toMatchObject({ caliber: '7N43' });
    expect(r.checks[0]?.text).toMatch(/代工/);
    expect(r.retake[0]?.part).toBe('dial');
  });
  it('with the orb logo seen, brand is Vivienne Westwood and Seiko is the movement', () => {
    const r = analyse({
      ...asSeenLive,
      category: 'fashion',
      brandEvidence: [
        { photo: 1, where: 'dial', kind: 'logo', text: 'orb with Saturn ring at 12', brand: 'Vivienne Westwood' },
        { photo: 3, where: 'caseback', kind: 'logo', text: 'orb logo', brand: 'Vivienne Westwood' },
        { photo: 3, where: 'caseback', kind: 'text', text: 'SEIKO 7N43-0A11', brand: 'Seiko' },
      ],
      movement: { maker: 'Seiko', caliber: '7N43', type: 'quartz' },
    });
    expect(r.brand).toBe('Vivienne Westwood');
    expect(r.confidence).not.toBe('high');
    expect(r.movement?.maker).toBe('Seiko');
    expect(r.headline).toBe('Vivienne Westwood 时装表，Seiko 7N43 石英机芯代工');
    expect(r.valueNote).toMatch(/不属于收藏级/);
    expect(r.candidates[0]?.movementCode).toBe(true);
    expect(r.marketQuery).toEqual({ brand: 'Vivienne Westwood', kind: 'watch', line: undefined, query: '' });
  });
  it('model says Seiko but only evidence is a dial logo of another brand → that brand, flagged', () => {
    const r = resolveBrand({ ...asSeenLive, brandEvidence: [{ photo: 1, where: 'dial', kind: 'logo', text: 'orb', brand: 'Vivienne Westwood' }] });
    expect(r.brand).toBe('Vivienne Westwood');
    expect(r.conflict).toBe(true);
    expect(r.note).toMatch(/Seiko/);
  });
});

describe('movement makers are not brands', () => {
  it.each([
    ['Miyota', 'MIYOTA 2035', 'Fossil'],
    ['Ronda', 'RONDA 715', 'Michael Kors'],
    ['ETA', 'ETA 2824-2', 'Hamilton'],
  ])('%s movement in a %s… watch', (maker, text, real) => {
    const out: ModelOutput = { ...empty, brand: maker, brandEvidence: [
      { photo: 2, where: 'caseback', kind: 'text', text, brand: maker },
      { photo: 1, where: 'dial', kind: 'text', text: real.toUpperCase(), brand: real },
    ] };
    const r = analyse(out);
    expect(r.brand).toBe(real);
    expect(r.movement?.maker).toBe(maker);
    expect(r.confidence).not.toBe('high');
  });
  it('only a caliber engraving and no dial mark → brand unknown', () => {
    const r = analyse({ ...empty, brand: 'Miyota', brandEvidence: [{ photo: 1, where: 'movement', kind: 'caliber_code', text: '2035', brand: 'Miyota' }] });
    expect(r.brand).toBeNull();
    expect(r.headline).toMatch(/还认不出品牌/);
  });
  it('a real Seiko (SEIKO on the dial) stays Seiko and is not called outsourced', () => {
    const r = analyse({ ...empty, brand: 'Seiko', category: 'vintage_collectible',
      brandEvidence: [{ photo: 1, where: 'dial', kind: 'text', text: 'SEIKO', brand: 'Seiko' }, { photo: 2, where: 'caseback', kind: 'text', text: '6105-8110', brand: 'Seiko' }],
      candidates: [{ ref: '6105-8110', reason: 'case back' }], engravings: [{ photo: 2, where: 'caseback', text: '6105-8110' }] });
    expect(r.brand).toBe('Seiko');
    expect(r.brandConflict).toBe(false);
    expect(r.confidence).toBe('high');
    expect(r.candidates[0]?.refId).toBe('seiko-6105-8110');
    expect(r.headline).not.toMatch(/代工/);
    expect(r.marketQuery).toBeNull();
  });
  it('Grand Seiko dial with Seiko caliber is not a conflict', () => {
    const r = resolveBrand({ ...empty, brand: 'Grand Seiko', brandEvidence: [{ photo: 1, where: 'dial', kind: 'text', text: 'GS Grand Seiko', brand: 'Grand Seiko' }], movement: { maker: 'Seiko', caliber: '9F62', type: 'quartz' } });
    expect(r.brand).toBe('Grand Seiko');
    expect(r.conflict).toBe(false);
  });
  it('two different brand marks on dial and back → dial wins, capped at medium', () => {
    const r = analyse({ ...empty, brand: 'Tissot', brandEvidence: [
      { photo: 1, where: 'dial', kind: 'text', text: 'OMEGA', brand: 'Omega' }, { photo: 2, where: 'caseback', kind: 'text', text: 'TISSOT', brand: 'Tissot' }],
      candidates: [{ ref: '145.022', reason: '' }], engravings: [{ photo: 2, where: 'caseback', text: '145.022' }] });
    expect(r.brand).toBe('Omega');
    expect(r.confidence).toBe('medium');
    expect(r.checks[0]?.level).toBe('risk');
  });
  it('all-caps brand is shown in title case', () => {
    expect(resolveBrand({ ...empty, brand: 'CASIO', brandEvidence: [{ photo: 1, where: 'dial', kind: 'text', text: 'CASIO', brand: 'CASIO' }] }).brand).toBe('Casio');
  });
});

describe('parse new fields', () => {
  it('reads brandEvidence, movement, category and drops junk', () => {
    const o = parseModelOutput({ brand: 'null', brandEvidence: [{ where: 'wrist', kind: 'x', text: 'orb' }, {}], movement: { maker: 'Seiko', caliber: 'unknown' }, category: 'weird' });
    expect(o?.brand).toBeNull();
    expect(o?.brandEvidence).toEqual([{ photo: 0, where: 'other', kind: 'other', text: 'orb', brand: null }]);
    expect(o?.movement).toEqual({ maker: 'Seiko', caliber: null, type: null });
    expect(o?.category).toBe('unknown');
  });
});

describe('/v1/market rough price', () => {
  it('validates input', () => {
    expect(validateMarket({ brand: '' }).ok).toBe(false);
    expect(validateMarket({ brand: 'a'.repeat(41) }).ok).toBe(false);
    expect(validateMarket({ brand: 'Vivienne Westwood', query: '<script>' }).ok).toBe(false);
    expect(validateMarket({ brand: 'Vivienne Westwood', query: 'Orb' }).ok).toBe(true);
    expect(validateMarket({ brand: 'ヴィヴィアン' }).ok).toBe(true);
  });
  it('keeps titles that name the brand and drops parts and homages', () => {
    expect(keepTitle('Vivienne Westwood Orb ladies watch blue dial', 'Vivienne Westwood')).toBe(true);
    expect(keepTitle('VIVIENNEWESTWOOD watch', 'Vivienne Westwood')).toBe(true);
    expect(keepTitle('Ladies blue dial watch', 'Vivienne Westwood')).toBe(false);
    expect(keepTitle('Vivienne Westwood watch strap only', 'Vivienne Westwood')).toBe(false);
    expect(keepTitle('Vivienne Westwood style homage watch', 'Vivienne Westwood')).toBe(false);
  });
  const fx = { date: '2026-12-10', perEur: { EUR: 1, USD: 1, CAD: 1.5 } } as never;
  const obs = (id: string, title: string, usd: number): PriceObservation => ({ source: 'ebay', marketplace: 'EBAY_US', siteCountry: 'US', itemId: id, title, url: 'https://www.ebay.com/itm/' + id, priceType: 'asking', amount: usd, currency: 'USD', condition: 'Pre-owned', buyingOptions: [], listedAt: null, fetchedAt: '' });
  it('computes a CAD band, falls back to all conditions when few used, and dedupes across sites', async () => {
    const calls: (number[] | undefined)[] = [];
    const items = [obs('1', 'Vivienne Westwood watch', 100), obs('2', 'Vivienne Westwood Orb watch', 120), obs('3', 'Vivienne Westwood watch', 140), obs('4', 'Random watch', 10), obs('5', 'Vivienne Westwood strap only', 5)];
    const r = await roughMarket({ brand: 'Vivienne Westwood', query: '' }, { clientId: '', clientSecret: '' }, fx, async (_c, o) => { calls.push(o.conditionIds); return { total: items.length, items }; });
    expect(calls).toEqual([[3000], [3000], [3000], [3000], [3000], undefined, undefined, undefined, undefined, undefined]);
    expect(r.usedOnly).toBe(false);
    expect(r.n).toBe(3);
    expect(r.listings.length).toBe(3);
  });
  it('API returns 503 without eBay keys and 200 with a stub', async () => {
    clearMemCache();
    const post = (b: unknown) => new Request('https://x/v1/market', { method: 'POST', body: JSON.stringify(b) });
    expect((await handleApi(post({ brand: 'Casio' }), {})).status).toBe(503);
    const r = await handleApi(post({ brand: 'Casio', query: 'F-91W' }), {}, { fx: async () => fx, market: async () => ({ q: 'Casio F-91W', fetchedAt: '', fxDate: '', n: 7, dropped: 0, p25: 20, median: 25, p75: 30, usedOnly: true, exact: false, exactN: 0, similarN: 7, bySite: [], listings: [], errors: [] }) });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { median: number }).median).toBe(25);
  });
});

describe('retake prompts', () => {
  const mark = { photo: 1, where: 'dial' as const, kind: 'text' as const, text: 'X', brand: 'Tissot' };
  it('fashion watch with brand known: no nagging for a model number', () => {
    expect(analyse({ ...empty, brand: 'Tissot', category: 'fashion', brandEvidence: [mark] }).retake).toEqual([]);
  });
  it('mid-range watch with brand but no model asks for the case back', () => {
    expect(analyse({ ...empty, brand: 'Tissot', category: 'mid_range', brandEvidence: [mark] }).retake[0]?.part).toBe('caseback');
  });
});

describe('cross-check of two readings (live 2026-12-11: Rado / Nine West / Waterford misreads)', () => {
  const read = (brand: string | null) => analyse({ ...empty, brand, category: 'fashion', brandEvidence: brand ? [{ photo: 1, where: 'dial', kind: 'text', text: brand, brand }] : [] });
  it('agreeing brands pass through', () => expect(crossCheck(read('Vivienne Westwood'), read('VIVIENNE WESTWOOD')).brand).toBe('Vivienne Westwood'));
  it('disagreeing brands give no brand and ask for a closer photo', () => {
    const r = crossCheck(read('Rado'), read('Vivienne Westwood'));
    expect(r.brand).toBeNull();
    expect(r.confidence).toBe('low');
    expect(r.headline).toMatch(/Rado.*Vivienne Westwood/);
    expect(r.marketQuery).toBeNull();
    expect(r.retake[0]?.part).toBe('dial');
  });
  it('one reading only: brand kept but low with a warning', () => {
    const r = crossCheck(read(null), read('Nine West'));
    expect(r.brand).toBe('Nine West');
    expect(r.confidence).toBe('low');
    expect(r.headline).toBe('可能是 Nine West，还不确定');
    expect(r.marketQuery).toBeNull();
    expect(r.checks[0]?.level).toBe('risk');
  });
  it('/v1/identify runs both readers and adds the cost', async () => {
    resetLimiter();
    const call = (brand: string, usd: number) => async () => ({ text: JSON.stringify({ brand, brandEvidence: [{ where: 'dial', kind: 'text', text: brand, brand }] }), provider: 't', model: brand, tokensIn: 10, tokensOut: 5, usd });
    const req = new Request('https://x/v1/identify', { method: 'POST', body: JSON.stringify({ photos: [{ dataUrl: 'data:image/jpeg;base64,/9j/4AAQ' }] }) });
    const r = await handleApi(req, {}, { vision: call('Rado', 0.001), vision2: call('Vivienne Westwood', 0.002) });
    const j = (await r.json()) as { result: { brand: string | null }; meta: { usd: number } };
    expect(j.result.brand).toBeNull();
    expect(j.meta.usd).toBeCloseTo(0.003);
  });
});
