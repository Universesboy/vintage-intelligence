import { normalize } from '../match/classify';
import { quantile } from '../match/classify';

export interface Label { file: string; brand: string; ref: string; yearFrom: number | null; yearTo: number | null; engraving: string }
export interface Prediction {
  file: string; brand: string | null; candidates: string[]; era: { from: number; to: number } | null;
  engravingsRead: string[]; latencyMs: number; tokensIn: number | null; tokensOut: number | null; error: string | null;
}

export function parseLabels(csv: string): Label[] {
  const lines = csv.trim().split(/\r?\n/);
  const header = lines.shift()!.split(',').map(h => h.trim());
  const need = ['file', 'brand', 'ref', 'year_from', 'year_to', 'engraving'];
  for (const n of need) if (!header.includes(n)) throw new Error(`labels.csv missing column ${n}`);
  return lines.filter(l => l.trim()).map(line => {
    const cells = line.split(',').map(c => c.trim());
    const get = (k: string) => cells[header.indexOf(k)] ?? '';
    return {
      file: get('file'), brand: get('brand'), ref: get('ref'),
      yearFrom: get('year_from') ? Number(get('year_from')) : null,
      yearTo: get('year_to') ? Number(get('year_to')) : null,
      engraving: get('engraving'),
    };
  });
}

/** Compare refs ignoring punctuation and spacing ("145.022" == "145022", "6105-8110" == "6105 8110"). */
const refKey = (s: string) => normalize(s).replace(/[^0-9A-Z]/g, '');

export function scoreRun(labels: Label[], preds: Prediction[], priceInPerM: number | null, priceOutPerM: number | null) {
  const byFile = new Map(preds.map(p => [p.file, p]));
  let brand = 0, top1 = 0, top3 = 0, eraOk = 0, eraN = 0, engrN = 0, engrOk = 0, errors = 0;
  const lat: number[] = [];
  let tin = 0, tout = 0, tokN = 0;
  for (const l of labels) {
    const p = byFile.get(l.file);
    if (!p || p.error) { errors++; continue; }
    lat.push(p.latencyMs);
    if (p.brand && normalize(p.brand).includes(normalize(l.brand))) brand++;
    const keys = p.candidates.map(refKey);
    if (keys[0] === refKey(l.ref)) top1++;
    if (keys.includes(refKey(l.ref))) top3++;
    if (l.yearFrom !== null && l.yearTo !== null) {
      eraN++;
      if (p.era && p.era.from <= l.yearTo && p.era.to >= l.yearFrom) eraOk++;
    }
    if (l.engraving) {
      engrN++;
      if (p.engravingsRead.some(e => refKey(e).includes(refKey(l.engraving)))) engrOk++;
    }
    if (p.tokensIn !== null && p.tokensOut !== null) { tin += p.tokensIn; tout += p.tokensOut; tokN++; }
  }
  const n = labels.length;
  const ok = n - errors;
  const sorted = [...lat].sort((a, b) => a - b);
  const cost = priceInPerM !== null && priceOutPerM !== null && tokN > 0
    ? ((tin / tokN) * priceInPerM + (tout / tokN) * priceOutPerM) / 1e6 : null;
  return {
    n, errors,
    brandAcc: ok ? brand / ok : 0, top1: ok ? top1 / ok : 0, top3: ok ? top3 / ok : 0,
    eraOverlap: eraN ? eraOk / eraN : 0, engravingN: engrN, engravingRead: engrN ? engrOk / engrN : 0,
    p50Ms: sorted.length ? Math.round(quantile(sorted, 0.5)) : null,
    p95Ms: sorted.length ? Math.round(quantile(sorted, 0.95)) : null,
    costPerImageUsd: cost,
  };
}
