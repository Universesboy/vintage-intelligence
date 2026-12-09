/**
 * Rolex case-serial -> production year RANGE, decoded independently per source and then combined.
 * Rolex publishes no official table; sources are dealer-compiled and disagree, so the result is
 * always a range plus the per-source answers (evidence level 'estimated', never 'verified').
 */
export interface SerialRow { serial_start: string; year: number; source_id: string; kind: string; approx: number }
export interface SerialDecode {
  yearFrom: number | null;
  yearTo: number | null;
  perSource: Array<{ source_id: string; years: number[] }>;
  notes: string[];
}

const RESTART_SERIAL_MAX = 200_000; // early-1950s serials were >700k; restart began ~1954 near zero
const PRE_RESTART_MAX = 1_000_000; // pre-restart numbering ran up to 999,999 (both sources note the 1954 reset)

const num = (s: string) => Number(s.replace(/X/g, '0').replace(/[^0-9]/g, ''));

export function decodeRolexSerial(serialRaw: string, rows: SerialRow[]): SerialDecode {
  const serial = serialRaw.toUpperCase().replace(/[\s,]/g, '');
  const notes: string[] = ['Rolex 无官方序列号年份表；以下为经销商整理的估计值，可能相差 1 年'];
  const bySource = new Map<string, SerialRow[]>();
  for (const r of rows) bySource.set(r.source_id, [...(bySource.get(r.source_id) ?? []), r]);
  const perSource: SerialDecode['perSource'] = [];

  const letter = /^[A-Z]/.test(serial) ? serial[0]! : null;
  const n = num(letter ? serial.slice(1) : serial);

  for (const [source_id, list] of bySource) {
    const years = new Set<number>();
    if (letter) {
      const same = list.filter(r => r.kind === 'case_serial_letter' && r.serial_start[0] === letter)
        .sort((a, b) => num(a.serial_start.slice(1)) - num(b.serial_start.slice(1)));
      if (same.length) {
        const hit = [...same].reverse().find(r => num(r.serial_start.slice(1)) <= n);
        if (hit) years.add(hit.year);
        else years.add(same[0]!.year - 1); // letter used before the first dated start in this source
        // Concurrent prefixes: if this letter has several start years, the serial may belong to any up to the hit
      }
    } else {
      const numeric = list.filter(r => r.kind === 'case_serial_numeric').sort((a, b) => a.year - b.year);
      const restartYear = numeric.find(r => num(r.serial_start) < RESTART_SERIAL_MAX)?.year;
      const post = numeric.filter(r => restartYear !== undefined && r.year >= restartYear);
      const pre = numeric.filter(r => restartYear === undefined || r.year < restartYear);
      const pick = (seq: SerialRow[]) => {
        const sorted = [...seq].sort((a, b) => num(a.serial_start) - num(b.serial_start));
        return [...sorted].reverse().find(r => num(r.serial_start) <= n);
      };
      const a = pick(post);
      if (a) years.add(a.year);
      const b = pick(pre);
      if (b && n < PRE_RESTART_MAX) {
        // Same number also fits the pre-restart sequence (e.g. 750,000 could be 1952 or 1962).
        years.add(b.year);
      }
      if (numeric.some(r => r.approx)) notes.push(`${source_id} 部分条目为近似值（含 XXX）`);
      const backwards = post.some((r, i) => i > 0 && num(r.serial_start) < num(post[i - 1]!.serial_start));
      if (backwards) notes.push(`${source_id} 年份起始号不单调（数据自相矛盾），该来源结果可信度降低`);
    }
    perSource.push({ source_id, years: [...years].sort() });
  }

  const all = perSource.flatMap(p => p.years);
  if (!all.length) return { yearFrom: null, yearTo: null, perSource, notes: [...notes, '无法从现有来源解码'] };
  const distinctAcross = new Set(all);
  if (distinctAcross.size > 1) notes.push('来源之间或序列号重置前后存在多个可能年份，取并集');
  return { yearFrom: Math.min(...all) , yearTo: Math.max(...all), perSource, notes };
}
