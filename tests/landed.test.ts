import { describe, expect, it } from 'vitest';
import { landedCost } from '../src/cost/landed';
import type { FxTable } from '../src/fx/ecb';

// Fixed FX table for deterministic tests (1 EUR = 180 JPY = 1.6 CAD -> 1 JPY = 0.008889 CAD).
const fx: FxTable = { date: '2026-12-08', perEur: { EUR: 1, JPY: 180, CAD: 1.6 }, source: 'ECB' };
const jpyToCad = (j: number) => (j / 180) * 1.6;

describe('landedCost', () => {
  it('Seiko (JP origin), 48h+, Yukon: refund applied, CPTPT free duty, GST 5% on excess', () => {
    const r = landedCost({ shopPriceJpyInclTax: 110_000, originCountry: 'JP', province: 'YT', trip: '48h_plus', claimJpRefund: true }, fx);
    const paid = jpyToCad(100_000);           // 110k incl. 10% tax -> 100k after refund
    const dutiable = paid - 800;
    expect(r.totalPreferentialCad).toBeCloseTo(paid + dutiable * 0.05, 1);
    expect(r.totalMfnCad).toBeCloseTo(paid + dutiable * 0.05 + dutiable * 0.05 * 1.05, 1);
    expect(r.lines.find(l => l.label === '加拿大关税')!.note).toContain('CPTPT');
  });

  it('Rolex (CH origin) bought in Japan uses SLT, not CPTPT', () => {
    const r = landedCost({ shopPriceJpyInclTax: 450_000, originCountry: 'CH', province: 'ON', trip: '48h_plus', claimJpRefund: true }, fx);
    const duty = r.lines.find(l => l.label === '加拿大关税')!;
    expect(duty.note).toContain('SLT');
    expect(duty.cad).toBe(0);
    const paid = jpyToCad(450_000 / 1.1);
    expect(r.totalPreferentialCad).toBeCloseTo(paid + (paid - 800) * 0.13, 1);
  });

  it('Hong Kong origin gets MFN 5% in both totals', () => {
    const r = landedCost({ shopPriceJpyInclTax: 220_000, originCountry: 'HK', province: 'YT', trip: '48h_plus', claimJpRefund: false }, fx);
    expect(r.totalPreferentialCad).toBe(r.totalMfnCad);
  });

  it('24-48h trip over CAD 200: whole value is dutiable', () => {
    const r = landedCost({ shopPriceJpyInclTax: 110_000, originCountry: 'JP', province: 'YT', trip: '24_to_48h', claimJpRefund: true }, fx);
    const dutiable = r.lines.find(l => l.label.startsWith('应税价值'))!.cad!;
    expect(dutiable).toBeCloseTo(jpyToCad(100_000), 1);
  });

  it('exemption already used by other goods', () => {
    const r = landedCost({ shopPriceJpyInclTax: 110_000, originCountry: 'JP', province: 'YT', trip: '48h_plus', claimJpRefund: true, otherGoodsCad: 1000 }, fx);
    const dutiable = r.lines.find(l => l.label.startsWith('应税价值'))!.cad!;
    expect(dutiable).toBeCloseTo(jpyToCad(100_000), 1);
  });

  it('below JP minimum: no refund, warning', () => {
    const r = landedCost({ shopPriceJpyInclTax: 4_000, originCountry: 'JP', province: 'YT', trip: '48h_plus', claimJpRefund: true }, fx);
    expect(r.warnings.join()).toContain('5,000');
    expect(r.lines.some(l => l.label.startsWith('日本消费税退税'))).toBe(false);
  });

  it('service estimate is excluded unless the user provides it', () => {
    const a = landedCost({ shopPriceJpyInclTax: 110_000, originCountry: 'JP', province: 'YT', trip: '48h_plus', claimJpRefund: false }, fx);
    const b = landedCost({ shopPriceJpyInclTax: 110_000, originCountry: 'JP', province: 'YT', trip: '48h_plus', claimJpRefund: false, serviceEstimateCad: 500 }, fx);
    expect(b.totalPreferentialCad - a.totalPreferentialCad).toBeCloseTo(500, 2);
    expect(a.lines.find(l => l.label.startsWith('保养'))!.cad).toBeNull();
  });
});
