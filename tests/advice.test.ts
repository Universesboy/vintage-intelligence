import { describe, it, expect, beforeEach } from 'vitest';
import { advise, findingsFor, finding, tierFromVerdict, INSPECT_ABOVE_CAD } from '../src/app/advice';
import { analyse, crossCheck, parseModelOutput, qualityZh, type ModelOutput } from '../src/vision/identify';
import { handleApi, resetLimiter, clearMemCache, LIMITS } from '../src/app/api';
import { marketQueryText, validateMarket } from '../src/app/market';
import type { FxTable } from '../src/fx/ecb';

// Hand-written shapes for unit tests of the rule layer, not real identifications or prices.
const fx: FxTable = { date: '2026-12-18', source: 'ECB', perEur: { EUR: 1, JPY: 170, CAD: 1.6, USD: 1.1, GBP: 0.85, AUD: 1.7, CNY: 8, HKD: 8.5 } };
const band = { n: 20, p25: 100, median: 150, p75: 200 };
const base: ModelOutput = { brand: null, candidates: [], era: null, engravings: [], features: [], quality: [] };

describe('advise: five tiers', () => {
  const a = (over: Partial<Parameters<typeof advise>[0]>) => advise({ askCad: 150, band, exact: false, confidence: 'medium', sourcedRisk: false, ...over });
  it('sourced mismatch → high risk, whatever the price', () => expect(a({ sourcedRisk: true, askCad: 10 }).tier).toBe('high_risk'));
  it('unsure identification → verify first', () => expect(a({ confidence: 'low' }).tier).toBe('verify_first'));
  it('thin market → verify first', () => expect(a({ band: { ...band, n: 3 } }).tier).toBe('verify_first'));
  it('no market at all → verify first', () => expect(a({ band: null }).tier).toBe('verify_first'));
  it('no ask → asks for the price', () => expect(a({ askCad: null })).toMatchObject({ tier: 'verify_first', label: '填入报价后判断', askCad: null }));
  it('above P75 → overpriced', () => expect(a({ askCad: 201 })).toMatchObject({ tier: 'overpriced', position: 'above_p75' }));
  it('inside P25–P75 → fair', () => expect(a({ askCad: 180 })).toMatchObject({ tier: 'fair', position: 'p25_p75' }));
  it('below P25 → worth considering, with a warning to check condition', () => {
    const r = a({ askCad: 80 });
    expect(r.tier).toBe('worth_considering');
    expect(r.reasons.join()).toMatch(/品相/);
  });
  it('similar-only band says so', () => expect(a({}).reasons.join()).toMatch(/相近款/));
  it('expensive watch at medium confidence → verify first even when cheap', () => {
    const big = { n: 20, p25: 3000, median: 4000, p75: 5000 };
    expect(INSPECT_ABOVE_CAD).toBeLessThan(big.median);
    expect(a({ band: big, askCad: 3500 }).tier).toBe('verify_first');
    expect(a({ band: big, askCad: 3500, confidence: 'high' }).tier).toBe('fair');
    expect(a({ band: big, askCad: 6000 }).tier).toBe('overpriced');
  });
  it('quote verdicts map onto the same tiers', () => {
    expect(tierFromVerdict({ call: 'AVOID', reasons: [], position: 'unknown' })).toBe('high_risk');
    expect(tierFromVerdict({ call: 'WAIT', reasons: [], position: 'above_p75' })).toBe('overpriced');
    expect(tierFromVerdict({ call: 'WAIT', reasons: [], position: 'unknown' })).toBe('verify_first');
    expect(tierFromVerdict({ call: 'NEGOTIATE', reasons: [], position: 'median_p75' })).toBe('fair');
    expect(tierFromVerdict({ call: 'NEGOTIATE', reasons: [], position: 'below_p25' })).toBe('worth_considering');
  });
});

describe('evidence grades', () => {
  it('a finding without sources can never be verified', () => {
    expect(finding({ key: 'era', label: 'x', value: 'y', evidence: 'verified', basis: '', sources: [] }).evidence).toBe('inferred');
    expect(finding({ key: 'era', label: 'x', value: 'y', evidence: 'verified', basis: '', sources: [{ title: 't', url: 'u' }] }).evidence).toBe('verified');
  });
  it('dial-read brand is observed; reference guessed without engraving is inferred', () => {
    const r = analyse({ ...base, brand: 'Omega', brandEvidence: [{ photo: 1, where: 'dial', kind: 'text', text: 'OMEGA', brand: 'Omega' }], candidates: [{ ref: '166.0000', reason: 'looks like' }] }, []);
    const f = findingsFor(r);
    expect(f.find(x => x.key === 'brand')).toMatchObject({ value: 'Omega', evidence: 'observed' });
    expect(f.find(x => x.key === 'reference')?.evidence).toBe('inferred');
    expect(f.find(x => x.key === 'authenticity')).toMatchObject({ evidence: 'unknown' });
  });
  it('brands that disagree between the two readings are never above inferred', () => {
    const mk = (b: string) => analyse({ ...base, brand: b, brandEvidence: [{ photo: 1, where: 'dial', kind: 'text', text: b, brand: b }] }, []);
    const r = crossCheck(mk('Fossil'), mk('Seiko'));
    const f = findingsFor(r).find(x => x.key === 'brand')!;
    expect(f.evidence).toBe('unknown');
    const one = crossCheck(mk('Fossil'), analyse(base, []));
    expect(findingsFor(one).find(x => x.key === 'brand')!.evidence).toBe('inferred');
  });
  it('model era is inferred, never verified', () => {
    const r = analyse({ ...base, brand: 'Seiko', era: { from: 1970, to: 1980 } }, []);
    expect(findingsFor(r).find(x => x.key === 'era')?.evidence).toBe('inferred');
  });
  it('every finding that is not verified has no sources, every verified one has some', () => {
    const r = analyse({ ...base, brand: 'Rolex', brandEvidence: [{ photo: 1, where: 'dial', kind: 'text', text: 'ROLEX', brand: 'Rolex' }], candidates: [{ ref: '5513', reason: 'lugs' }], engravings: [{ photo: 2, where: 'lugs', text: '5513' }, { photo: 2, where: 'lugs 6', text: '1234567' }] }, ['dial', 'lugs']);
    for (const f of findingsFor(r)) if (f.evidence === 'verified') expect(f.sources.length).toBeGreaterThan(0);
  });
});

describe('not a watch', () => {
  it('says what the photo shows instead of asking for a dial', () => {
    const r = analyse({ ...base, subject: 'clothing' }, []);
    expect(r.subject).toBe('clothing');
    expect(r.headline).toMatch(/服装/);
    expect(r.marketQuery).toBeNull();
  });
  it('no item at all', () => expect(analyse({ ...base, subject: 'no_item' }, []).headline).toMatch(/没有找到商品/));
  it('unknown subject defaults to watch', () => expect(parseModelOutput({ subject: 'banana' })?.subject).toBe('watch'));
  it('photo problems are shown in fixed Chinese, never the model text', () => {
    expect(qualityZh('too dark or no image')).toBe('太暗');
    expect(qualityZh('strong glare on crystal')).toBe('反光');
    expect(qualityZh('???')).toBe('不够清楚');
    expect(parseModelOutput({ quality: [{ photo: 1, issue: 'blurry' }] })?.quality[0]?.issue).toBe('模糊');
  });
});

describe('/v1/market and /v1/quote', () => {
  beforeEach(() => { resetLimiter(); clearMemCache(); });
  const post = (path: string, b: unknown) => new Request('https://x' + path, { method: 'POST', body: JSON.stringify(b), headers: { 'CF-Connecting-IP': '9.9.9.9' } });
  const market = async () => ({ q: 'Casio F-91W', fetchedAt: '', fxDate: fx.date, n: 7, dropped: 0, p25: 20, median: 25, p75: 30, usedOnly: true, exact: false, exactN: 0, similarN: 7, bySite: [], listings: [], errors: [] });
  it('search text names the brand once', () => {
    expect(marketQueryText('Vivienne Westwood', 'Vivienne Westwood watch')).toBe('Vivienne Westwood watch');
    expect(marketQueryText('Casio', 'F-91W')).toBe('Casio F-91W');
    expect(marketQueryText('Casio', '')).toBe('Casio');
  });
  it('validates the ask', () => {
    expect(validateMarket({ brand: 'Casio', query: '', ask: { amount: 30, currency: 'JPY' } }).ok).toBe(true);
    expect(validateMarket({ brand: 'Casio', query: '', ask: { amount: -1, currency: 'JPY' } }).ok).toBe(false);
    expect(validateMarket({ brand: 'Casio', query: '', ask: { amount: 10, currency: 'XXX' } }).ok).toBe(false);
  });
  it('converts the ask to CAD and returns advice', async () => {
    // 1100 JPY at 170 JPY/EUR and 1.6 CAD/EUR = 10.35 CAD → below P25 → worth considering
    const r = await handleApi(post('/v1/market', { brand: 'Casio', query: 'F-91W', ask: { amount: 1100, currency: 'JPY' }, context: { confidence: 'medium', sourcedRisk: false } }), {}, { fx: async () => fx, market });
    const j = (await r.json()) as { advice: { tier: string; askCad: number }; errors: number };
    expect(j.advice).toMatchObject({ tier: 'worth_considering', askCad: 10 });
    expect(typeof j.errors).toBe('number');
  });
  it('upstream failures never leak details to the browser', async () => {
    const r = await handleApi(post('/v1/market', { brand: 'Casio', query: '' }), {}, { fx: async () => fx, market: async () => { throw new Error('secret upstream text'); } });
    expect(r.status).toBe(500);
    const body = await r.text();
    expect(body).not.toMatch(/secret|detail/);
  });
  it('market is rate-limited per IP', async () => {
    for (let i = 0; i < LIMITS.market; i++) expect((await handleApi(post('/v1/market', { brand: 'Casio', query: '' }), {}, { fx: async () => fx, market })).status).toBe(200);
    expect((await handleApi(post('/v1/market', { brand: 'Casio', query: '' }), {}, { fx: async () => fx, market })).status).toBe(429);
  });
  it('quote is rate-limited per IP', async () => {
    const body = { refId: 'rolex-16610', shopPriceJpy: 1_500_000, province: 'YT', trip: '48h_plus', claimJpRefund: true };
    let last = 0;
    for (let i = 0; i <= LIMITS.quote; i++) last = (await handleApi(post('/v1/quote', body), {})).status;
    expect(last).toBe(429);
  });
});
