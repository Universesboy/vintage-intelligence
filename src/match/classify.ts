import type { ProbeRef } from '../kb/probe-references';

/** Match levels, see phase1 doc §2.5. Only `exact` may enter the main price band. */
export type MatchLevel = 'exact' | 'near' | 'similar' | 'excluded' | 'unrelated';

export interface Classification {
  level: MatchLevel;
  reasons: string[];
}

/** NFKC folds full-width digits/letters (common in Japanese titles) to ASCII, then uppercase. */
export function normalize(title: string): string {
  return title.normalize('NFKC').toUpperCase().replace(/\s+/g, ' ').trim();
}

const BRAND_WORDS: Record<ProbeRef['brand'], string[]> = {
  Rolex: ['ROLEX', 'ロレックス'],
  Omega: ['OMEGA', 'オメガ'],
  Seiko: ['SEIKO', 'セイコー'],
  'Grand Seiko': ['GRAND SEIKO', 'グランドセイコー', 'GRANDSEIKO'],
};

const FAMILY_WORDS: Record<string, string[]> = {
  Submariner: ['SUBMARINER', 'サブマリーナ'],
  'GMT-Master': ['GMT', 'GMTマスター'],
  'GMT-Master II': ['GMT', 'GMTマスター'],
  Datejust: ['DATEJUST', 'デイトジャスト'],
  Explorer: ['EXPLORER', 'エクスプローラー'],
  Speedmaster: ['SPEEDMASTER', 'スピードマスター'],
  'Seamaster 300': ['SEAMASTER', 'シーマスター'],
  'Seamaster Diver 300M': ['SEAMASTER', 'シーマスター'],
  Constellation: ['CONSTELLATION', 'コンステレーション'],
  '62MAS': ['62MAS', 'DIVER', 'ダイバー'],
  Diver: ['DIVER', 'ダイバー'],
  '44GS': ['44GS'],
  '45GS': ['45GS'],
  '57GS': ['57GS'],
  '61GS': ['61GS'],
};

/** Listing is not a complete genuine watch: parts, accessories, homages. */
const EXCLUDE_WORDS = [
  'DIAL ONLY', 'BEZEL INSERT', 'INSERT ONLY', 'CROWN ONLY', 'BRACELET ONLY', 'CLASP ONLY', 'BOX ONLY',
  'EMPTY BOX', 'FOR PARTS', 'PARTS ONLY', 'CASE ONLY', 'MOVEMENT ONLY', 'HANDS ONLY', 'STRAP ONLY',
  'BOOKLET', 'MANUAL ONLY', 'PAPERS ONLY', 'TAG ONLY', 'FITS ', 'FOR ROLEX', 'FOR OMEGA', 'FOR SEIKO',
  'WATCH PART', ' PART FOR', ' PARTS ', 'WINDING STEM', ' STEM ', 'CRYSTAL', 'GASKET', 'SPRING BAR',
  'END LINK', 'ENDLINK', 'BEZEL ONLY', 'GENUINE CROWN', '600-0 CROWN', 'CROWN 6MM', 'CROWN 7MM',
  // Parts in other languages and part names seen in the 2026-12-11 audit sample.
  'CASE BACK', 'CASEBACK', 'GEHÄUSEBODEN', 'LÜNETTENEINSATZ', ' ZEIGER', ' KRONE', ' CORONA ', ' BLENDE', ' TEIL',
  'BOITIER', ' CASSA ', 'HOLDER RING', 'BRACELET LINKS', 'LINKS BRACELET', 'LINKS ONLY', 'HANDS SUIT',
  'HANDS SET', 'HAND SET', 'CROWN SET', 'NIPPLE DIAL,', 'BACK CASE', ' GEHÄUSE ', 'GLIEDERARMBAND',
  'WERBUNG', 'PROOF DIAL', 'WARRANTY GUARANTEE', ' CASE ONLY', 'LÜNETTE BAKELIT', 'HOMAGE', 'REPLICA', 'TRIBUTE', 'INSPIRED', ' STYLE ', 'NH35', 'NH36', 'SEIKO MOD', 'CUSTOM BUILD',
  '文字盤のみ', 'ベゼルのみ', '箱のみ', '空箱', 'ケースのみ', 'ブレスのみ', 'ベルトのみ', '部品', 'パーツ',
  'ジャンク', 'オマージュ', '冊子', 'タグのみ', 'ギャラのみ',
];

/** Complete watch, but with signs of non-original parts: goes to `near`, never `exact`. */
const MODIFIED_WORDS = [
  'REDIAL', 'REFINISHED DIAL', 'RESTORED DIAL', 'SERVICE DIAL', 'SERVICE HANDS', 'SERVICE BEZEL',
  'AFTERMARKET', 'AFTER MARKET', 'NON ORIGINAL', 'NON-ORIGINAL', 'NOT ORIGINAL', 'REPLACEMENT',
  'FRANKEN', 'GENERIC', 'リダン', 'リダイアル', '社外', '後年', '交換', 'サービスダイアル', 'サービス文字盤',
  'アフター', '純正ではない',
];

/** Keyword form for matching: like normalize() but keeps edge spaces, which mark word boundaries. */
function kw(w: string): string {
  return w.normalize('NFKC').toUpperCase();
}

/** Parts, accessories, homages and replicas: not a complete genuine watch. */
export function isExcludedTitle(title: string): boolean {
  const norm = ` ${normalize(title)} `;
  return EXCLUDE_WORDS.some(w => norm.includes(kw(w)));
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Finds the reference in a normalized title.
 * Boundary rule: the reference must not be glued to other digits (so "1601" does not match "16014").
 * Returns the letters glued right after it (e.g. "LV" in "16610LV"), or null if not found.
 */
export function findRef(norm: string, ref: ProbeRef): { suffix: string } | null {
  // "REF.5513" / "REF 5513" / "REF5513" -> "REF 5513" so the letter boundary below still works.
  const text = norm.replace(/REF\.?\s*/g, 'REF ');
  const spellings = [ref.ref, ...(ref.aliases ?? [])].map(s => normalize(s));
  for (const sp of spellings) {
    // Suffix may be glued ("16610LV") or follow a space/hyphen ("16610 LV"); a separated suffix
    // only counts when it is one the reference list knows about (see distinctFrom).
    const re = new RegExp(`(?<![0-9A-Z])${escapeRe(sp)}(?![0-9])([A-Z]*)(?:[ -]([A-Z]{1,3})(?![A-Z0-9]))?`, 'g');
    const m = re.exec(text);
    if (m) {
      const glued = m[1] ?? '';
      const spaced = m[2] ?? '';
      const known = (ref.distinctFrom ?? []).map(normalize);
      if (!glued && spaced && known.includes(normalize(ref.ref) + spaced)) return { suffix: spaced };
      return { suffix: glued };
    }
  }
  return null;
}

export function classify(title: string, ref: ProbeRef, otherRefsSameFamily: ProbeRef[] = []): Classification {
  const norm = ` ${normalize(title)} `;
  const reasons: string[] = [];

  const brandOk = BRAND_WORDS[ref.brand].some(w => norm.includes(normalize(w)))
    // A Grand Seiko listing often only says "SEIKO ... 44GS"; accept family code as brand proof.
    || (ref.brand === 'Grand Seiko' && BRAND_WORDS.Seiko.some(w => norm.includes(w)) && norm.includes(normalize(ref.family)));
  if (!brandOk) return { level: 'unrelated', reasons: ['brand not in title'] };

  const excl = EXCLUDE_WORDS.find(w => norm.includes(kw(w)));
  if (excl) return { level: 'excluded', reasons: [`exclude keyword: ${excl.trim()}`] };
  // "Lünette" (bezel) is a part on its own, but full-watch listings describe it too
  // ("schwarzes Zifferblatt, schwarze Lünette"). Exclude only without full-watch words.
  if (norm.includes('LÜNETTE') && !/ZIFFERBLATT| UHR|DATUM|HERREN|AUTOMATIK/.test(norm)) {
    return { level: 'excluded', reasons: ['exclude keyword: LÜNETTE (no full-watch words)'] };
  }

  // Parts sellers list every compatible reference ("for 1016 1500 1600 1601 1603 1655").
  // A real watch listing names one or two references; three or more distinct 4–6 digit numbers
  // (years 1900–2099 aside) means a compatibility list.
  const refLike = new Set((norm.match(/(?<![0-9A-Z.\-])\d{4,6}(?![0-9])/g) ?? []).filter(n => !/^(19|20)\d\d$/.test(n)));
  if (refLike.size >= 3) return { level: 'excluded', reasons: [`compatibility list: ${[...refLike].slice(0, 4).join(' ')}`] };

  const hit = findRef(norm, ref);
  if (hit) {
    const fullRef = normalize(ref.ref) + hit.suffix;
    if (hit.suffix && (ref.distinctFrom ?? []).map(normalize).includes(fullRef)) {
      return { level: 'unrelated', reasons: [`different model ${fullRef}`] };
    }
    const conflict = otherRefsSameFamily.find(o => o.ref !== ref.ref && findRef(norm, o));
    if (conflict) reasons.push(`also mentions ${conflict.ref}`);
    if (hit.suffix) reasons.push(`unknown suffix ${hit.suffix}`);
    const mod = MODIFIED_WORDS.find(w => norm.includes(kw(w)));
    if (mod) reasons.push(`modified: ${mod}`);
    return { level: reasons.length ? 'near' : 'exact', reasons: reasons.length ? reasons : ['ref + brand in title'] };
  }

  const fam = (FAMILY_WORDS[ref.family] ?? [ref.family]).find(w => norm.includes(normalize(w)));
  if (fam) return { level: 'similar', reasons: [`family word ${fam}, ref not stated`] };
  return { level: 'unrelated', reasons: ['no ref or family word'] };
}

/** Robust stats; drops exact matches priced below 30% of the median (likely parts/mislabelled). */
export function priceStats(values: number[]): { n: number; dropped: number; p25?: number; median?: number; p75?: number } {
  if (values.length === 0) return { n: 0, dropped: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const med0 = quantile(sorted, 0.5);
  const kept = sorted.filter(v => v >= med0 * 0.3);
  return {
    n: kept.length,
    dropped: sorted.length - kept.length,
    p25: quantile(kept, 0.25),
    median: quantile(kept, 0.5),
    p75: quantile(kept, 0.75),
  };
}

export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const a = sorted[lo]!;
  const b = sorted[hi]!;
  return a + (b - a) * (pos - lo);
}
