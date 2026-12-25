import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { advise } from '../src/app/advice';

interface Dom { lo: number; hi: number; dots: number[] }
interface In { p25: number; p75: number; dots?: number[]; ask?: number }
const win: { VIAxis?: { domain(o: In): Dom; fraction(v: number, d: Dom): number } } = {};
new Function('window', readFileSync('site/price-axis.js', 'utf8'))(win);
const { domain, fraction } = win.VIAxis!;

// Live result for VV292TQSL, 24 December 2026.
const band = { n: 5, p25: 267, median: 302, p75: 385 };
const dots = [183, 267, 302, 385, 660];

describe('price axis', () => {
  it('puts the seller on the same side of the band as the server advice', () => {
    for (const ask of [1, 100, 222, 266, 267, 302, 385, 386, 600, 5000, 1e6]) {
      const pos = advise({ askCad: ask, band, exact: true, confidence: 'high', sourcedRisk: false }).position;
      const d = domain({ ...band, dots, ask }), f = fraction(ask, d), a = fraction(band.p25, d), b = fraction(band.p75, d);
      if (pos === 'below_p25') expect(f).toBeLessThan(a);
      if (pos === 'p25_p75') { expect(f).toBeGreaterThanOrEqual(a); expect(f).toBeLessThanOrEqual(b); }
      if (pos === 'above_p75') expect(f).toBeGreaterThan(b);
      expect(f).toBeGreaterThanOrEqual(0.01); expect(f).toBeLessThanOrEqual(0.99);
    }
  });
  it('keeps every listing on the axis, in price order', () => {
    const d = domain({ ...band, dots });
    const f = dots.map(v => fraction(v, d));
    expect(d.dots).toEqual(dots);
    expect(f).toEqual([...f].sort((x, y) => x - y));
    expect(f[0]).toBeGreaterThan(0.01); expect(f[4]).toBeLessThan(0.99);
  });
  it('leaves out a wildly high listing instead of squashing the band', () => {
    const d = domain({ ...band, dots: [...dots, 9000] });
    expect(d.dots).toEqual(dots);
    expect(fraction(band.p75, d) - fraction(band.p25, d)).toBeGreaterThan(0.1);
  });
  it('a silly asking price does not squash the band', () => {
    const d = domain({ ...band, dots, ask: 1e6 });
    expect(fraction(band.p75, d) - fraction(band.p25, d)).toBeGreaterThan(0.1);
  });
  it('copes with a zero-width band', () => {
    const f = fraction(200, domain({ p25: 200, p75: 200, dots: [200, 200, 200, 200] }));
    expect(f).toBeCloseTo(0.5);
  });
});
