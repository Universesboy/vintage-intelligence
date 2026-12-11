// Unit-test fixtures: hand-written listing titles (labelled test data, never used outside tests).
import { describe, expect, it } from 'vitest';
import { classify, findRef, normalize, priceStats } from '../src/match/classify';
import { PROBE_REFS } from '../src/kb/probe-references';

const ref = (r: string) => PROBE_REFS.find(x => x.ref === r)!;
const sameFamily = (r: string) => PROBE_REFS.filter(x => x.family === ref(r).family);

describe('normalize / findRef', () => {
  it('folds full-width digits from Japanese titles', () => {
    expect(normalize('ロレックス　サブマリーナ　５５１３')).toBe('ロレックス サブマリーナ 5513');
    expect(findRef(normalize('ロレックス　サブマリーナ　５５１３'), ref('5513'))).not.toBeNull();
  });
  it('does not match a ref glued to more digits', () => {
    expect(findRef(normalize('Rolex Datejust 16014'), ref('1601'))).toBeNull();
    expect(findRef(normalize('Rolex Submariner 116610LN'), ref('16610'))).toBeNull();
  });
  it('accepts REF prefixes', () => {
    expect(findRef(normalize('Rolex Ref.5513 Submariner'), ref('5513'))).not.toBeNull();
    expect(findRef(normalize('Rolex REF5513'), ref('5513'))).not.toBeNull();
  });
  it('matches Omega aliases', () => {
    expect(findRef(normalize('Omega Speedmaster ST145022-69'), ref('145.022'))).not.toBeNull();
    expect(findRef(normalize('Omega Speedmaster 145022-69'), ref('145.022'))).not.toBeNull();
    expect(findRef(normalize('Omega Speedmaster ST 145.022-71 Professional'), ref('145.022'))).not.toBeNull();
  });
});

describe('classify', () => {
  it('exact: brand + ref, no modification words', () => {
    expect(classify('1967 Rolex Submariner 5513 Meters First', ref('5513'), sameFamily('5513')).level).toBe('exact');
  });
  it('near: service dial', () => {
    const c = classify('Rolex Submariner 5513 service dial 1978', ref('5513'), sameFamily('5513'));
    expect(c.level).toBe('near');
    expect(c.reasons.join()).toContain('SERVICE DIAL');
  });
  it('near: Japanese redial marker', () => {
    expect(classify('ロレックス サブマリーナ 5513 リダン', ref('5513'), sameFamily('5513')).level).toBe('near');
  });
  it('excluded: parts and homages', () => {
    expect(classify('Bezel insert fits Rolex Submariner 5513', ref('5513')).level).toBe('excluded');
    expect(classify('Seiko 6309-7040 homage NH35', ref('6309-7040')).level).toBe('excluded');
    expect(classify('セイコー 6105-8110 ジャンク', ref('6105-8110')).level).toBe('excluded');
  });
  it('unrelated: distinct model with known suffix', () => {
    expect(classify('Rolex Submariner 16610LV Kermit', ref('16610')).level).toBe('unrelated');
  });
  it('near: unknown suffix', () => {
    expect(classify('Rolex Submariner 16610T 2005', ref('16610')).level).toBe('near');
  });
  it('similar: family word but no ref', () => {
    expect(classify('Vintage Rolex Submariner no date 1960s', ref('5513')).level).toBe('similar');
  });
  it('near: title mentions two refs of the same family', () => {
    expect(classify('Rolex Submariner 5512 / 5513 bracelet watch', ref('5513'), sameFamily('5513')).level).toBe('near');
  });
  it('Grand Seiko listed as SEIKO + family code', () => {
    expect(classify('SEIKO 44GS 4420-9000 hand winding', ref('4420-9000')).level).toBe('exact');
  });
  it('unrelated: wrong brand', () => {
    expect(classify('Tudor Submariner 7928', ref('5513')).level).toBe('unrelated');
  });
});

describe('priceStats', () => {
  it('drops prices below 30% of median', () => {
    const s = priceStats([100, 9000, 10000, 11000, 12000, 13000]);
    expect(s.dropped).toBe(1);
    expect(s.n).toBe(5);
    expect(s.median).toBe(11000);
  });
  it('handles empty input', () => {
    expect(priceStats([]).n).toBe(0);
  });
});

describe('parts listings (probe 2026-12-11 findings)', () => {
  const r1016 = PROBE_REFS.find(r => r.ref === '1016')!;
  it('excludes crown parts that list many compatible references', () => {
    expect(classify('Rolex Genuine 600-0 Crown 6mm Datejust Watch Part 1016 1500 1600 1601 1603 1655', r1016).level).toBe('excluded');
    expect(classify('Genuine Rolex 600-0 Crown Winding Stem 6mm for Datejust 1016 1500 1600 1601', r1016).level).toBe('excluded');
  });
  it('keeps a real watch listing that names a year and the reference', () => {
    expect(classify('1967 Rolex Explorer 1016 Steel Watch Box Papers', r1016).level).toBe('exact');
  });
});

describe('audit sample 2026-12-11 (10 random exact matches per reference)', () => {
  const get = (r: string) => PROBE_REFS.find(x => x.ref === r)!;
  it.each([
    ['rolex 1680 Submariner Date 24-704-0 Corona Krone', '1680'],
    ['Rolex Org. Zeiger Ref. 1680', '1680'],
    ['Omega vintage Seamaster 300  hands suit - ref 165.014, 165.024.', '165.024'],
    ['Original Omega Seamaster 300 Gehäuseboden Caseback 165.024 112ST1650024', '165.024'],
    ['OMEGA SEAMASTER 300 LINKS BRACELET NEW OLD STOCK REF. 165.024 "VINTAGE 60´S"', '165.024'],
    ['Original Omega Seamaster 300 Lünette Bezel 165.024 166.024 082ST1660324', '165.024'],
    ['Omega Speedmaster 321 Movement Holder Ring  - 2998 - 105.012 105.003 new', '105.012'],
    ['Grand Seiko 44GS 44KS 4420-9000 Case Back King Seiko', '4420-9000'],
    ['Seiko SKX007 SKX399 SKX173 7s26-0020 Serie Original Blende Teil. 8601 469A. NOS', '7S26-0020'],
  ])('excludes part listing: %s', (title, r) => {
    expect(classify(title, get(r)).level).toBe('excluded');
  });
  it('treats "16610 LV" as the LV model, not 16610', () => {
    expect(classify('ROLEX Vintage 40mm Stainless SUBMARINER Green Bezel KERMIT 16610 LV', get('16610')).level).toBe('unrelated');
  });
  it('still accepts full watches from the sample', () => {
    expect(classify('Rolex Red Submariner 1680 MARK VI Stainless Steel 40mm Automatic Men\'s Watch', get('1680')).level).toBe('exact');
    expect(classify('Rolex Submariner Date 16610 40mm Black Dial Stainless Steel Oyster 2006', get('16610')).level).toBe('exact');
    expect(classify('OMEGA Seamaster 300 - 165.024 - Great Condition - 1968', get('165.024')).level).toBe('exact');
  });
});

describe('German bezel / seconds-hand wording', () => {
  const get = (r: string) => PROBE_REFS.find(x => x.ref === r)!;
  it('keeps full watches that mention the bezel or seconds hand', () => {
    expect(classify('Rolex Submariner 1680 Stahl, schwarzes Zifferblatt, schwarze Lünette, Datum, 200m', get('1680')).level).toBe('exact');
    expect(classify('ROLEX SUBMARINER Date 16610 schwarz U Nummer Sekundenzeiger Herren', get('16610')).level).toBe('exact');
  });
  it('excludes bare bezels', () => {
    expect(classify('Rolex Gmt Master 2 16710 Schwarze Lünette', get('16710')).level).toBe('excluded');
    expect(classify('VERBLASSTE ROLEX LÜNETTENEINSATZ FÜR GMT 1675 CAL.1570 (ROTE RÜCKSEITE)', get('1675')).level).toBe('excluded');
  });
});
