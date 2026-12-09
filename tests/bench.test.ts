// Scoring logic only. Labels/predictions below are hand-written test fixtures, not benchmark results.
import { describe, expect, it } from 'vitest';
import { parseLabels, scoreRun, type Prediction } from '../src/bench/score';

const csv = `file,brand,ref,year_from,year_to,engraving
a.jpg,Rolex,5513,1962,1990,5513
b.jpg,Omega,145.022,1968,1981,
c.jpg,Seiko,6105-8110,1970,1977,6105-8110`;

const p = (file: string, o: Partial<Prediction>): Prediction => ({
  file, brand: null, candidates: [], era: null, engravingsRead: [], latencyMs: 1000, tokensIn: 1000, tokensOut: 200, error: null, ...o,
});

describe('bench scoring', () => {
  it('parses labels and rejects missing columns', () => {
    expect(parseLabels(csv)).toHaveLength(3);
    expect(() => parseLabels('file,brand\na.jpg,Rolex')).toThrow(/missing column/);
  });
  it('computes top-1/top-3, era overlap, engraving read, cost', () => {
    const s = scoreRun(parseLabels(csv), [
      p('a.jpg', { brand: 'Rolex', candidates: ['5513', '5512'], era: { from: 1966, to: 1972 }, engravingsRead: ['REF 5513'] }),
      p('b.jpg', { brand: 'OMEGA', candidates: ['145.012', '145022'], era: { from: 1990, to: 1995 } }),
      p('c.jpg', { error: 'timeout' }),
    ], 0.27, 0.85);
    expect(s.errors).toBe(1);
    expect(s.top1).toBe(0.5);
    expect(s.top3).toBe(1);
    expect(s.brandAcc).toBe(1);
    expect(s.eraOverlap).toBe(0.5);
    expect(s.engravingN).toBe(1); // c.jpg errored, b has no engraving label
    expect(s.engravingRead).toBe(1);
    expect(s.costPerImageUsd).toBeCloseTo((1000 * 0.27 + 200 * 0.85) / 1e6, 10);
  });
  it('cost unknown when prices not set', () => {
    expect(scoreRun(parseLabels(csv), [p('a.jpg', {})], null, null).costPerImageUsd).toBeNull();
  });
});
