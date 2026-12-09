/**
 * ECB euro foreign exchange reference rates (daily).
 * Reuse policy: free incl. commercial use, provided the source is quoted ("Source: ECB statistics")
 * https://www.ecb.europa.eu/stats/ecb_statistics/governance_and_quality_framework/html/usage_policy.en.html
 */
export interface FxTable { date: string; perEur: Record<string, number>; source: 'ECB' }

export async function fetchEcbDaily(): Promise<FxTable> {
  const res = await fetch('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml');
  if (!res.ok) throw new Error(`ECB ${res.status}`);
  return parseEcbXml(await res.text());
}

export function parseEcbXml(xml: string): FxTable {
  const date = /time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(xml)?.[1];
  if (!date) throw new Error('ECB: no date in XML');
  const perEur: Record<string, number> = { EUR: 1 };
  for (const m of xml.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([0-9.]+)['"]/g)) {
    perEur[m[1]!] = Number(m[2]);
  }
  return { date, perEur, source: 'ECB' };
}

export function convert(amount: number, from: string, to: string, fx: FxTable): number {
  const a = fx.perEur[from];
  const b = fx.perEur[to];
  if (a === undefined || b === undefined) throw new Error(`No ECB rate for ${from}->${to} on ${fx.date}`);
  return (amount / a) * b;
}
