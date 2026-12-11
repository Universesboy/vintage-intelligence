import { describe, it, expect, beforeEach } from 'vitest';
import { parseModelOutput, analyse, matchSupported, rolexSerialYears, type ModelOutput } from '../src/vision/identify';
import { handleApi, validatePhotos, allow, resetLimiter, MAX_B64 } from '../src/app/api';

// Model outputs below are hand-written shapes for unit tests of the rule layer, not real identifications.
const base: ModelOutput = { brand: 'Rolex', candidates: [], era: null, engravings: [], features: [], quality: [] };
const tinyJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

describe('parseModelOutput', () => {
  it('reads JSON wrapped in prose and fences', () => {
    const o = parseModelOutput('Here:\n```json\n{"brand":"Omega","candidates":[{"ref":"145.022","reason":"caseback"}]}\n```');
    expect(o?.brand).toBe('Omega');
    expect(o?.candidates[0]?.ref).toBe('145.022');
  });
  it('accepts an already-parsed object', () => expect(parseModelOutput({ brand: 'Seiko', candidates: [] })?.brand).toBe('Seiko'));
  it('returns null on garbage', () => { expect(parseModelOutput('no json here')).toBeNull(); expect(parseModelOutput('{broken')).toBeNull(); });
  it('caps candidates at 3 and drops empty refs', () => {
    const o = parseModelOutput({ brand: 'Rolex', candidates: [{ ref: '' }, { ref: 'a' }, { ref: 'b' }, { ref: 'c' }, { ref: 'd' }] });
    expect(o?.candidates.map(c => c.ref)).toEqual(['a', 'b', 'c']);
  });
  it('rejects nonsense era', () => expect(parseModelOutput({ era: { from: 1990, to: 1980 } })?.era).toBeNull());
});

describe('matchSupported', () => {
  it.each([['5513', 'Rolex', 'rolex-5513'], ['ST 145.022', 'Omega', 'omega-145.022'], ['145022', null, 'omega-145.022'], ['6105 8110', 'Seiko', 'seiko-6105-8110']])(
    '%s → %s', (ref, brand, id) => expect(matchSupported(ref, brand)?.brand).toBeDefined() && expect(matchSupported(ref, brand) && `${matchSupported(ref, brand)!.brand}-${matchSupported(ref, brand)!.ref}`.toLowerCase().replace(/[^a-z0-9.]+/g, '-')).toBe(id));
  it('never fuzzy-matches', () => { expect(matchSupported('551', 'Rolex')).toBeUndefined(); expect(matchSupported('16610LV', 'Rolex')).toBeUndefined(); });
  it('respects brand', () => expect(matchSupported('5513', 'Omega')).toBeUndefined());
});

describe('analyse', () => {
  it('high confidence only when the ref is read from an engraving photo', () => {
    const out = { ...base, candidates: [{ ref: '5513', reason: 'between lugs' }], engravings: [{ photo: 2, where: 'between lugs 12', text: '5513' }] };
    expect(analyse(out, ['dial', 'lugs']).confidence).toBe('high');
    expect(analyse(out, ['dial']).confidence).toBe('medium');
  });
  it('dial-only guess is medium and asks for the lug photo with a Japanese line', () => {
    const r = analyse({ ...base, candidates: [{ ref: '5513', reason: 'no date, dial' }] }, ['dial']);
    expect(r.confidence).toBe('medium');
    expect(r.retake[0]?.part).toBe('lugs');
    expect(r.retake[0]?.ja).toMatch(/ラグ/);
  });
  it('unsupported refs get no refId', () => {
    const r = analyse({ ...base, candidates: [{ ref: '6538', reason: 'big crown' }] }, ['dial']);
    expect(r.candidates[0]?.refId).toBeNull();
  });
  it('unknown brand is low', () => expect(analyse({ ...base, brand: null, candidates: [{ ref: 'x', reason: '' }] }, ['dial']).confidence).toBe('low'));
  it('flags a serial outside the reference production years, with sources', () => {
    // 5513 is 1962–1990 in the KB; a 1955 serial must be flagged.
    const r = analyse({ ...base, candidates: [{ ref: '5513', reason: '' }], engravings: [{ photo: 1, where: 'lugs 12', text: '5513' }, { photo: 1, where: 'lugs 6', text: '150000' }] }, ['lugs']);
    const c = r.checks.find(c => c.kind === 'serial_year');
    expect(c?.level).toBe('risk');
    expect(c?.sources.length).toBeGreaterThan(1);
  });
  it('accepts a serial inside the range', () => {
    const r = analyse({ ...base, candidates: [{ ref: '5513', reason: '' }], engravings: [{ photo: 1, where: 'lugs 12', text: '5513' }, { photo: 1, where: 'lugs 6', text: '5000000' }] }, ['lugs']);
    expect(r.checks.find(c => c.kind === 'serial_year')?.level).toBe('ok');
  });
  it('flags a wrong caliber against the KB', () => {
    const out = { ...base, brand: 'Omega', candidates: [{ ref: '145.022', reason: '' }], engravings: [{ photo: 1, where: 'movement', text: 'OMEGA 321' }] };
    expect(analyse(out, ['movement']).checks.find(c => c.kind === 'caliber')?.level).toBe('risk');
    const ok = { ...out, engravings: [{ photo: 1, where: 'movement', text: 'OMEGA 861' }] };
    expect(analyse(ok, ['movement']).checks.find(c => c.kind === 'caliber')?.level).toBe('ok');
  });
  it('says the KB has nothing for refs without entries', () => {
    expect(analyse({ ...base, candidates: [{ ref: '16610', reason: '' }] }, ['dial']).checks.some(c => c.kind === 'no_kb')).toBe(true);
  });
});

describe('rolexSerialYears', () => {
  it('maps numeric and letter serials from both sources', () => {
    expect(rolexSerialYears('5000000').length).toBe(2);
    expect(rolexSerialYears('L123456').every(y => y.year >= 1988 && y.year <= 1990)).toBe(true);
    expect(rolexSerialYears('hello')).toEqual([]);
  });
});

describe('/v1/identify', () => {
  beforeEach(() => resetLimiter());
  const post = (body: unknown) => new Request('https://x/v1/identify', { method: 'POST', body: JSON.stringify(body) });
  it('validates photo count, part, format and size', () => {
    expect(validatePhotos({ photos: [] }).ok).toBe(false);
    expect(validatePhotos({ photos: Array(5).fill({ part: 'dial', dataUrl: tinyJpeg }) }).ok).toBe(false);
    expect(validatePhotos({ photos: [{ part: 'wrist', dataUrl: tinyJpeg }] }).ok).toBe(false);
    expect(validatePhotos({ photos: [{ part: 'dial', dataUrl: 'data:image/gif;base64,AAAA' }] }).ok).toBe(false);
    expect(validatePhotos({ photos: [{ part: 'dial', dataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(MAX_B64 + 4) }] }).ok).toBe(false);
    expect(validatePhotos({ photos: [{ part: 'dial', dataUrl: tinyJpeg }] }).ok).toBe(true);
  });
  it('503 when no vision provider is configured', async () => {
    expect((await handleApi(post({ photos: [{ part: 'dial', dataUrl: tinyJpeg }] }), {})).status).toBe(503);
  });
  it('502 with a clear message when the model returns garbage', async () => {
    const r = await handleApi(post({ photos: [{ part: 'dial', dataUrl: tinyJpeg }] }), {}, { vision: async () => ({ text: 'sorry', provider: 't', model: 't', tokensIn: 1, tokensOut: 1, usd: 0 }) });
    expect(r.status).toBe(502);
  });
  it('returns analysed result and cost', async () => {
    const r = await handleApi(post({ photos: [{ part: 'lugs', dataUrl: tinyJpeg }] }), {}, { vision: async () => ({ text: JSON.stringify({ brand: 'Rolex', candidates: [{ ref: '5513', reason: 'lugs' }], engravings: [{ photo: 1, where: 'lugs', text: '5513' }] }), provider: 't', model: 'm', tokensIn: 1000, tokensOut: 200, usd: 0.0004 }) });
    const j = (await r.json()) as { result: { confidence: string; candidates: { refId: string }[] }; meta: { usd: number } };
    expect(r.status).toBe(200);
    expect(j.result.confidence).toBe('high');
    expect(j.result.candidates[0]?.refId).toBe('rolex-5513');
    expect(j.meta.usd).toBe(0.0004);
  });
  it('rate-limits per IP', () => {
    for (let i = 0; i < 12; i++) expect(allow('1.2.3.4', 0)).toBe(true);
    expect(allow('1.2.3.4', 1000)).toBe(false);
    expect(allow('1.2.3.4', 11 * 60 * 1000)).toBe(true);
  });
});
