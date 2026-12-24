import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { advise } from '../src/app/advice';

const win: { VIMeter?: { fraction(v: number, p25: number, p75: number): number } } = {};
new Function('window', readFileSync('site/meter.js', 'utf8'))(win);
const fraction = win.VIMeter!.fraction;

describe('price meter', () => {
  const band = { n: 16, p25: 341, median: 403, p75: 430 };
  it('puts the needle in the same zone as the server advice', () => {
    for (const ask of [1, 100, 340, 341, 403, 430, 431, 600, 5000]) {
      const pos = advise({ askCad: ask, band, exact: true, confidence: 'high', sourcedRisk: false }).position;
      const f = fraction(ask, band.p25, band.p75), e = 1e-9;
      if (pos === 'below_p25') expect(f).toBeLessThan(1 / 3);
      if (pos === 'p25_p75') { expect(f).toBeGreaterThanOrEqual(1 / 3 - e); expect(f).toBeLessThanOrEqual(2 / 3 + e); }
      if (pos === 'above_p75') expect(f).toBeGreaterThan(2 / 3);
      expect(f).toBeGreaterThanOrEqual(0.02); expect(f).toBeLessThanOrEqual(0.98);
    }
  });
  it('copes with a zero-width band', () => { expect(fraction(200, 200, 200)).toBe(0.5); });
});
