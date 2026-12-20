import { describe, it, expect, beforeEach } from 'vitest';
import { parseItemOutput, analyseItem, CARE_RULE_SOURCE, ITEM_PROMPT } from '../src/vision/item';
import { roughMarket, sameItem, summarise, CSA_CATEGORY, validateMarket } from '../src/app/market';
import { handleApi, resetLimiter, clearMemCache } from '../src/app/api';
import { advise } from '../src/app/advice';
import type { PriceObservation } from '../src/connectors/ebay';
import type { FxTable } from '../src/fx/ecb';

// Hand-written model-output shapes for the rule layer; not real identifications or prices.
const levis = {
  subject: 'clothing', brand: "Levi's",
  brandEvidence: [{ photo: 1, where: 'neck_label', text: "LEVI'S BIG E", brand: "Levi's" }],
  itemType: 'denim trucker jacket', line: '70505',
  materials: [{ text: '100% cotton', fromLabel: true }],
  labels: { careLabel: true, rn: 'RN 15765', madeIn: 'USA', sizeTag: '40', otherText: ['70505'] },
  condition: [{ photo: 1, observation: 'fading at cuffs' }], eraGuess: { from: 1967, to: 1971 }, eraReasons: ['Big E red tab'],
  authenticityNotes: [], quality: [{ photo: 2, issue: 'blurry' }],
};
const fx: FxTable = { date: '2026-12-18', source: 'ECB', perEur: { EUR: 1, USD: 1.1, CAD: 1.6, GBP: 0.85, AUD: 1.7, JPY: 170 } };

describe('item reading', () => {
  it('parses and normalises RN digits and photo problems', () => {
    const o = parseItemOutput(JSON.stringify(levis))!;
    expect(o.labels.rn).toBe('15765');
    expect(o.quality[0]?.issue).toBe('模糊');
    expect(o.subject).toBe('clothing');
  });
  it('brand comes from a readable label; style alone gives no brand', () => {
    const noLabel = analyseItem(parseItemOutput({ ...levis, brandEvidence: [] })!);
    expect(noLabel.brand).toBeNull();
    expect(noLabel.marketQuery).toBeNull();
    expect(noLabel.retake.length).toBe(1);
    const r = analyseItem(parseItemOutput(levis)!);
    expect(r.brand).toBe("Levi's");
    expect(r.findings.find(f => f.key === 'brand')?.evidence).toBe('observed');
    expect(r.marketQuery).toMatchObject({ brand: "Levi's", kind: 'item', line: '70505' });
  });
  it('care label is a sourced clue; RN is observed and never turned into a year; era guess is inferred', () => {
    const r = analyseItem(parseItemOutput(levis)!);
    const care = r.findings.find(f => f.label.includes('洗涤标签'))!;
    expect(care.evidence).toBe('verified');
    expect(care.sources[0]).toEqual(CARE_RULE_SOURCE);
    const rn = r.findings.find(f => f.label.includes('RN'))!;
    expect(rn.evidence).toBe('observed');
    expect(rn.value).toBe('RN 15765');
    expect(r.findings.find(f => f.label === '可能年代')?.evidence).toBe('inferred');
  });
  it('never gives an authenticity verdict', () => {
    const r = analyseItem(parseItemOutput({ ...levis, authenticityNotes: ['logo font looks uneven'] })!);
    const a = r.findings.find(f => f.key === 'authenticity')!;
    expect(a.evidence).toBe('unknown');
    expect(a.basis).toMatch(/logo font/);
  });
  it('materials without a label are inferred and ask for the care label', () => {
    const r = analyseItem(parseItemOutput({ ...levis, materials: [{ text: 'cotton denim', fromLabel: false }], labels: { careLabel: false, rn: null, madeIn: null, sizeTag: null, otherText: [] } })!);
    expect(r.findings.find(f => f.label === '材质')?.evidence).toBe('inferred');
    expect(r.retake[0]?.why).toMatch(/洗标/);
  });
});

describe('item prices: same vs similar', () => {
  const obs = (id: string, title: string, usd: number, m = 'EBAY_US'): PriceObservation => ({ source: 'ebay', marketplace: m, siteCountry: null, itemId: id, title, url: 'https://www.ebay.com/itm/' + id, priceType: 'asking', amount: usd, currency: 'USD', condition: 'Pre-owned', buyingOptions: [], listedAt: null, fetchedAt: '' });
  it('same item needs every line token in the title', () => {
    expect(sameItem("Vintage Levi's 70505 Big E jacket", '70505')).toBe(true);
    expect(sameItem("Vintage Levi's trucker jacket", '70505')).toBe(false);
    expect(sameItem('anything', undefined)).toBe(false);
    expect(sameItem('Omega Seamaster 300M Chrono 2225.80 blue', '2225.80.00')).toBe(true);
    expect(sameItem('Omega Seamaster 300M 2531.80', '2225.80.00')).toBe(false);
  });
  it('uses same-item titles when there are at least 4, else says the band is similar items', () => {
    const l = (cad: number, same: boolean, m = 'EBAY_US') => ({ title: 't', url: 'u', marketplace: m, amount: cad, currency: 'CAD', cad, condition: null, same });
    const few = summarise('q', [l(100, true), l(110, true), l(300, false), l(320, false), l(340, false)], [], true, fx);
    expect(few).toMatchObject({ exact: false, exactN: 2, similarN: 3, n: 5 });
    const many = summarise('q', [l(100, true), l(110, true, 'EBAY_GB'), l(120, true), l(130, true), l(900, false)], [], true, fx);
    expect(many).toMatchObject({ exact: true, exactN: 4, n: 4 });
    expect(many.bySite.map(s => s.marketplace)).toEqual(['EBAY_US', 'EBAY_GB']);
  });
  it('searches clothing in the Clothing, Shoes & Accessories category on five sites', async () => {
    const cats: string[] = [], sites: string[] = [];
    const items = [obs('1', "Levi's 70505 jacket", 200), obs('2', "Levi's 70505 big e", 220), obs('3', "Levi's 70505", 240), obs('4', "Levi's 70505 type 3", 260), obs('5', "Levi's denim jacket", 90)];
    const r = await roughMarket({ brand: "Levi's", query: '70505 denim trucker jacket', kind: 'item', line: '70505' }, { clientId: '', clientSecret: '' }, fx, async (_c, o) => { cats.push(o.categoryId!); sites.push(o.marketplace); return { total: items.length, items }; });
    expect(new Set(cats)).toEqual(new Set([CSA_CATEGORY]));
    expect(sites).toEqual(['EBAY_US', 'EBAY_CA', 'EBAY_GB', 'EBAY_DE', 'EBAY_AU']);
    expect(r.exact).toBe(true);
    expect(r.exactN).toBe(4);
  });
  it('validates kind and line', () => {
    expect(validateMarket({ brand: "Levi's", query: 'jacket', kind: 'item', line: '<b>' }).ok && (validateMarket({ brand: "Levi's", query: 'jacket', kind: 'item', line: '<b>' }) as { value: { line?: string } }).value.line).toBeUndefined();
    expect((validateMarket({ brand: "Levi's", query: 'jacket', kind: 'item', line: '70505' }) as { value: { kind: string } }).value.kind).toBe('item');
  });
  it('item advice talks about clothing, not watch movements', () => {
    const a = advise({ askCad: 50, band: { n: 10, p25: 100, median: 150, p75: 200 }, exact: false, confidence: 'medium', sourcedRisk: false, kind: 'item' });
    expect(a.reasons.join()).toMatch(/污渍/);
    expect(a.reasons.join()).not.toMatch(/走时/);
  });
  it('low-confidence item advice does not mention watches', () => {
    const a = advise({ askCad: 80, band: { n: 10, p25: 100, median: 150, p75: 200 }, exact: true, confidence: 'low', sourcedRisk: false, kind: 'item' });
    expect(a.tier).toBe('verify_first');
    expect(a.reasons.join()).not.toMatch(/表/);
  });
  it('item prompt asks for Chinese observations and forbids registry claims', () => {
    expect(ITEM_PROMPT).toMatch(/simplified Chinese/);
    expect(ITEM_PROMPT).toMatch(/consistent with/);
  });
});

describe('/v1/identify item stage', () => {
  beforeEach(() => { resetLimiter(); clearMemCache(); });
  const photo = { photos: [{ dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' }] };
  const call = (text: unknown) => async () => ({ text, provider: 'anthropic', model: 'm', tokensIn: 1, tokensOut: 1, usd: 0.01 });
  const req = () => new Request('https://x/v1/identify', { method: 'POST', body: JSON.stringify(photo) });
  it('a clothing photo gets the item reading and item findings', async () => {
    const r = await handleApi(req(), {}, { vision: call({ subject: 'clothing', brand: null, candidates: [], era: null, engravings: [], features: [], quality: [] }), item: call(levis) });
    const j = (await r.json()) as { result: { subject: string; brand: string; findings: { key: string }[] }; meta: { usd: number } };
    expect(j.result.subject).toBe('clothing');
    expect(j.result.brand).toBe("Levi's");
    expect(j.result.findings.some(f => f.key === 'authenticity')).toBe(true);
    expect(j.meta.usd).toBeCloseTo(0.02);
  });
  it('if the item reading fails, the user still gets a plain answer', async () => {
    const r = await handleApi(req(), {}, { vision: call({ subject: 'bag', brand: null, candidates: [], era: null, engravings: [], features: [], quality: [] }), item: async () => { throw new Error('down'); } });
    const j = (await r.json()) as { result: { headline: string } };
    expect(r.status).toBe(200);
    expect(j.result.headline).toMatch(/包/);
  });
});

describe('regressions from the 2026-12-19 live run', () => {
  it('no item: no graded rows and no dial-specific advice', async () => {
    const { analyse } = await import('../src/vision/identify');
    const { findingsFor } = await import('../src/app/advice');
    const r = analyse({ subject: 'no_item', brand: null, candidates: [], era: null, engravings: [], features: [], quality: [] }, []);
    expect(findingsFor(r)).toEqual([]);
    expect(r.retake[0]?.why).not.toMatch(/表盘/);
  });
  it('brand hidden but a look-alike reference: says it is only a guess', async () => {
    const { analyse } = await import('../src/vision/identify');
    const r = analyse({ subject: 'watch', brand: null, candidates: [{ ref: '2225.80', reason: 'design' }], era: null, engravings: [], features: [], quality: [] }, []);
    expect(r.confidence).toBe('low');
    expect(r.valueNote).toMatch(/2225\.80.*推测/);
  });
});
