/**
 * Photo identification: model output → candidates, confidence, retake prompts and sourced checks.
 * The model only reports what it can read or see; every judgement here is rule-based so that
 * nothing about originality comes from the model's memory (phase1 PRD §3, instruction 2026-12-11).
 */
import { PROBE_REFS, type ProbeRef } from '../kb/probe-references';
import { refId } from '../app/quote';
import seed from '../../kb/seed/kb-seed-v1.json';

export type Part = 'dial' | 'caseback' | 'lugs' | 'movement' | 'other';
export const PARTS: Part[] = ['dial', 'caseback', 'lugs', 'movement', 'other'];
export const PART_ZH: Record<Part, string> = { dial: '表盘', caseback: '底盖', lugs: '表耳之间', movement: '机芯', other: '其他' };

export const VISION_PROMPT = `You look at 1–4 photos of ONE item, usually a wristwatch (any brand, any age: luxury, vintage, fashion, everyday). Photos are numbered.
Report only what is visible. Do not fill gaps from memory of what a model "should" look like.

The most common mistake to avoid: the BRAND of a watch is whoever's name or logo is on the dial, case back logo, crown or clasp.
Movement makers (Seiko/SII/TMI/Epson, Miyota/Citizen, Ronda, ETA, Sellita, ISA) build movements for many fashion and designer brands.
A movement or case code engraved on the case back (e.g. "7N43-0A11", "2035", "715", "2824-2", "VX42") tells you who MADE THE MOVEMENT, not the brand.
If the dial or case back shows another brand's logo (for example an orb with a Saturn-like ring = Vivienne Westwood), that logo is the brand.
If you see a logo you cannot name, describe it in brandEvidence and set brand to null rather than guessing a movement maker.

Return ONLY a JSON object with these keys:
{"subject": "watch"|"clothing"|"shoes"|"bag"|"other_item"|"no_item",
 "brand": string|null,
 "brandEvidence": [{"photo": number, "where": "dial"|"caseback"|"crown"|"clasp"|"movement"|"other", "kind": "text"|"logo"|"caliber_code"|"other", "text": string, "brand": string|null}],
 "movement": {"maker": string|null, "caliber": string|null, "type": "quartz"|"automatic"|"manual"|"smart"|null},
 "collection": string|null,
 "category": "vintage_collectible"|"luxury"|"mid_range"|"fashion"|"mass_market"|"smart"|"unknown",
 "candidates": [{"ref": string, "reason": string}],
 "era": {"from": number, "to": number} | null,
 "engravings": [{"photo": number, "where": string, "text": string}],
 "features": [{"photo": number, "part": string, "observation": string}],
 "quality": [{"photo": number, "issue": string}]}
Rules:
- brandEvidence: every brand name, logo or maker mark you see, where it is, and which brand it points to. A logo with no readable name: describe it in "text".
- movement: only what is printed/engraved (e.g. maker "Seiko", caliber "7N43"). type only if the dial, case back or movement says so, or the caliber is one you know.
- collection: model line or family name if printed or clearly identifiable (e.g. "Orb", "Submariner", "Seymour"). Else null.
- category: fashion = designer/fashion house watch with outsourced movement; mass_market = everyday brands (Casio, Timex, Fossil, basic Seiko/Citizen); luxury = Swiss/Japanese high-end; vintage_collectible = older watch that collectors seek.
- candidates: at most 3 reference/model numbers, best first, only if something in the photos supports it (say what in "reason"). A movement/case code like "7N43-0A11" may be listed as a candidate but its reason must say it is the movement/case code.
- engravings: copy exactly the numbers/letters you can read. Use "?" for unreadable characters.
- features: short factual observations (dial colour and text, hands, lume, bezel, crown, bracelet, case back). No verdict about originality.
- subject: what the photos mainly show. "no_item" = no product visible (blank, scenery, a person's face). If it is not a watch, still fill brand/brandEvidence from labels or logos you can read, and leave the watch-only fields empty.
- quality: each issue is one of "glare", "blur", "cropped", "too_dark", "text_too_small".`;

export type EvidenceWhere = 'dial' | 'caseback' | 'crown' | 'clasp' | 'movement' | 'other';
export type EvidenceKind = 'text' | 'logo' | 'caliber_code' | 'other';
export type Category = 'vintage_collectible' | 'luxury' | 'mid_range' | 'fashion' | 'mass_market' | 'smart' | 'unknown';
const CATEGORIES: Category[] = ['vintage_collectible', 'luxury', 'mid_range', 'fashion', 'mass_market', 'smart', 'unknown'];
const WHERES: EvidenceWhere[] = ['dial', 'caseback', 'crown', 'clasp', 'movement', 'other'];
const KINDS: EvidenceKind[] = ['text', 'logo', 'caliber_code', 'other'];

export interface BrandEvidence { photo: number; where: EvidenceWhere; kind: EvidenceKind; text: string; brand: string | null }
export type Subject = 'watch' | 'clothing' | 'shoes' | 'bag' | 'other_item' | 'no_item';
const SUBJECTS: Subject[] = ['watch', 'clothing', 'shoes', 'bag', 'other_item', 'no_item'];
export const SUBJECT_ZH: Record<Subject, string> = { watch: '手表', clothing: '服装', shoes: '鞋', bag: '包', other_item: '其他商品', no_item: '没有商品' };
/** Photo problems in fixed plain Chinese; the model's own words are never shown. */
const QUALITY_ZH: [RegExp, string][] = [
  [/glare|reflect/i, '反光'], [/blur|focus/i, '模糊'], [/crop|cut ?off/i, '没拍全'], [/dark|no image/i, '太暗'], [/small|tiny|resolution/i, '文字太小'],
];
export function qualityZh(issue: string): string { return QUALITY_ZH.find(([re]) => re.test(issue))?.[1] ?? '不够清楚'; }

export interface ModelOutput {
  subject?: Subject;
  brand: string | null;
  brandEvidence?: BrandEvidence[];
  movement?: { maker: string | null; caliber: string | null; type: string | null } | null;
  collection?: string | null;
  category?: Category;
  candidates: { ref: string; reason: string }[];
  era: { from: number; to: number } | null;
  engravings: { photo: number; where: string; text: string }[];
  features: { photo: number; part: string; observation: string }[];
  quality: { photo: number; issue: string }[];
}

/** Tolerant parse: models sometimes wrap JSON in prose or code fences. */
export function parseModelOutput(raw: unknown): ModelOutput | null {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try { obj = JSON.parse(m[0]); } catch { return null; }
  }
  if (!obj || typeof obj !== 'object') return null;
  const o = obj as Record<string, unknown>;
  const arr = <T>(v: unknown, f: (x: Record<string, unknown>) => T | null): T[] =>
    Array.isArray(v) ? v.filter(x => x && typeof x === 'object').map(x => f(x as Record<string, unknown>)).filter((x): x is T => x !== null) : [];
  const str = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 300) : '');
  const opt = (v: unknown) => { const s = str(v); return s && !/^(null|none|unknown|n\/a)$/i.test(s) ? s : null; };
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);
  const era = o.era && typeof o.era === 'object' ? (o.era as Record<string, unknown>) : null;
  const mv = o.movement && typeof o.movement === 'object' ? (o.movement as Record<string, unknown>) : null;
  return {
    subject: SUBJECTS.includes(o.subject as Subject) ? (o.subject as Subject) : 'watch',
    brand: opt(o.brand),
    brandEvidence: arr(o.brandEvidence, x => (str(x.text) || opt(x.brand) ? {
      photo: num(x.photo),
      where: WHERES.includes(x.where as EvidenceWhere) ? (x.where as EvidenceWhere) : 'other',
      kind: KINDS.includes(x.kind as EvidenceKind) ? (x.kind as EvidenceKind) : 'other',
      text: str(x.text), brand: opt(x.brand),
    } : null)).slice(0, 12),
    movement: mv ? { maker: opt(mv.maker), caliber: opt(mv.caliber), type: opt(mv.type) } : null,
    collection: opt(o.collection),
    category: CATEGORIES.includes(o.category as Category) ? (o.category as Category) : 'unknown',
    candidates: arr(o.candidates, x => (str(x.ref) ? { ref: str(x.ref), reason: str(x.reason) } : null)).slice(0, 3),
    era: era && num(era.from) > 1900 && num(era.to) >= num(era.from) ? { from: num(era.from), to: num(era.to) } : null,
    engravings: arr(o.engravings, x => (str(x.text) ? { photo: num(x.photo), where: str(x.where), text: str(x.text) } : null)).slice(0, 20),
    features: arr(o.features, x => (str(x.observation) ? { photo: num(x.photo), part: str(x.part), observation: str(x.observation) } : null)).slice(0, 20),
    quality: arr(o.quality, x => (str(x.issue) ? { photo: num(x.photo), issue: qualityZh(str(x.issue)) } : null)).slice(0, 10),
  };
}

/**
 * Companies that make movements for other brands. A name from this list is only a brand when
 * the dial/case/crown/clasp says so; a caliber or case code on the back is not enough.
 * Keys are lower-case; values are the display name.
 */
const MOVEMENT_MAKERS: Record<string, string> = {
  'seiko': 'Seiko', 'seiko instruments': 'Seiko', 'sii': 'Seiko', 'tmi': 'Seiko', 'time module': 'Seiko', 'hattori': 'Seiko', 'seiko epson': 'Epson', 'epson': 'Epson',
  'miyota': 'Miyota', 'citizen': 'Citizen', 'ronda': 'Ronda', 'eta': 'ETA', 'sellita': 'Sellita', 'isa': 'ISA',
  'seagull': 'Seagull', 'hangzhou': 'Hangzhou', 'japan movt': 'Japan', 'japan movement': 'Japan', 'swiss movt': 'Swiss', 'swiss movement': 'Swiss',
};
export const movementMakerName = (b: string | null | undefined): string | null => (b ? MOVEMENT_MAKERS[b.trim().toLowerCase()] ?? null : null);

/** Seiko-family case-back code "CCCC-XXXX" (caliber-case), e.g. 7N43-0A11, 6105-8110, VX42-0AB0. */
const CASE_CODE = /\b([0-9][A-Z0-9][0-9]{2}|[A-Z]{2}[0-9]{2})-[0-9A-Z]{4}\b/;
/** Bare caliber-looking tokens: 7N43, 2035, 715, 2824-2, VX42, NH35, 1L45. */
const CALIBER_TOKEN = /^(?:[0-9][A-Z][0-9]{2}|[A-Z]{2}[0-9]{2}|[0-9]{3,4}(?:-[0-9])?|[0-9][A-Z][0-9]{2})$/;

const brandKey = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^a-z0-9぀-ヿ一-鿿]+/g, '');
/** Display-case a brand: keep the model's casing unless it is all caps. */
function displayBrand(s: string): string {
  const known = PROBE_BRANDS.find(b => brandKey(b) === brandKey(s));
  if (known) return known;
  return s === s.toUpperCase() && /[A-Z]/.test(s) ? s.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()) : s;
}
const PROBE_BRANDS = ['Rolex', 'Omega', 'Seiko', 'Grand Seiko'];
/** Evidence that says "this is the brand": a name or logo on the dial, case-back logo/text, crown or clasp. */
function isBrandMark(e: BrandEvidence): boolean {
  if (e.where === 'movement' || e.kind === 'caliber_code') return false;
  const t = e.text.normalize('NFKC').toUpperCase();
  if (CASE_CODE.test(t)) return false;
  // "SEIKO 7N43" / "MIYOTA 2035" on a case back: a maker name next to a caliber is a movement mark.
  if (movementMakerName(e.brand)) {
    const rest = t.replace(/\b(SEIKO|SII|TMI|EPSON|MIYOTA|CITIZEN|RONDA|ETA|SELLITA|ISA|JAPAN|SWISS|MOVT|MOVEMENT|CAL\.?|CALIBER|QUARTZ)\b/g, ' ').replace(/[^A-Z0-9-]+/g, ' ').trim();
    if (rest && rest.split(/\s+/).every(w => CALIBER_TOKEN.test(w))) return false;
  }
  return true;
}
const WHERE_RANK: Record<EvidenceWhere, number> = { dial: 0, caseback: 1, crown: 2, clasp: 3, other: 4, movement: 9 };

export interface BrandResolution {
  brand: string | null;
  /** Where the brand came from, for the "why" line. */
  basis: { where: EvidenceWhere; kind: EvidenceKind; text: string }[];
  movement: { maker: string | null; caliber: string | null; type: string | null } | null;
  /** True when the photos point at more than one brand (e.g. designer logo + movement maker engraving). */
  conflict: boolean;
  /** Plain-language note for the user when the model's first answer was corrected. */
  note: string | null;
}

/**
 * Decide the case brand from the evidence. Rule-based so that a movement maker read from a
 * case-back code can never become the brand on its own (bug 2026-12-11: Vivienne Westwood
 * watch with a Seiko 7N43 movement was reported as "Seiko, high confidence").
 */
export function resolveBrand(out: ModelOutput): BrandResolution {
  const ev = out.brandEvidence ?? [];
  const allText = [...out.engravings.map(e => e.text), ...ev.map(e => e.text)].join(' ').toUpperCase();
  const code = CASE_CODE.exec(allText);
  let caliber = out.movement?.caliber ?? (code ? code[1]! : null);
  if (caliber) caliber = caliber.toUpperCase();
  let maker = out.movement?.maker ? movementMakerName(out.movement.maker) ?? out.movement.maker : null;

  // Brand marks, best location first.
  const marks = ev.filter(e => e.brand && isBrandMark(e)).sort((a, b) => WHERE_RANK[a.where] - WHERE_RANK[b.where]);
  const markBrands = [...new Set(marks.map(m => brandKey(m.brand!)))];
  // Evidence that only names the movement maker (caliber codes, movement engravings).
  const movementOnly = ev.filter(e => e.brand && !isBrandMark(e));

  const claimed = out.brand;
  const claimedKey = claimed ? brandKey(claimed) : null;
  const claimedIsMaker = !!movementMakerName(claimed);
  const claimedHasMark = !!claimedKey && markBrands.includes(claimedKey);

  let brand: string | null = null;
  let note: string | null = null;
  let conflict = markBrands.length > 1;

  if (claimed && claimedHasMark) {
    brand = claimed;
    // Dial says one brand, another mark says something else: keep the dial, flag the conflict.
    const top = marks[0]!;
    if (brandKey(top.brand!) !== claimedKey && top.where === 'dial') { brand = top.brand!; conflict = true; }
  } else if (marks.length) {
    // The model's brand has no brand mark behind it; use the best mark instead.
    brand = marks[0]!.brand!;
    if (claimed && claimedKey !== brandKey(brand)) {
      conflict = true;
      if (claimedIsMaker) note = `照片里的 ${claimed} 字样是机芯或表壳编号（${caliber ?? '底盖刻印'}），说明机芯由 ${movementMakerName(claimed)} 代工，不是表的品牌。`;
    }
  } else if (claimed && claimedIsMaker && (code || movementOnly.some(e => brandKey(e.brand!) === claimedKey) || ev.length === 0 && caliber)) {
    // Only a movement/case code names this maker and nothing on the dial confirms it.
    brand = null; conflict = true;
    note = `只读到 ${claimed} 的机芯或表壳编号（${caliber ?? '底盖刻印'}）。很多时装和设计师品牌用 ${movementMakerName(claimed)} 代工机芯，所以这还不能说明品牌，请拍清表盘上的品牌字样或标志。`;
  } else if (claimed) {
    brand = claimed; // model's call without itemised evidence: allowed, but capped at medium below.
  }

  if (!maker) {
    const fromEv = movementOnly.map(e => movementMakerName(e.brand)).find(Boolean) ?? (claimedIsMaker && brand !== claimed ? movementMakerName(claimed) : null);
    maker = fromEv ?? null;
  }
  // A maker that is the brand itself (e.g. Seiko watch, Seiko movement) is not "outsourced"; keep it.
  const movement = maker || caliber || out.movement?.type ? { maker, caliber, type: out.movement?.type ?? null } : null;
  const basis = (brand ? marks.filter(m => brandKey(m.brand!) === brandKey(brand!)) : []).map(m => ({ where: m.where, kind: m.kind, text: m.text }));
  return { brand: brand ? displayBrand(brand) : null, basis, movement, conflict, note };
}

const squash = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Map a free-text reference to a supported one. Exact match on digits only; never fuzzy. */
export function matchSupported(ref: string, brand: string | null): ProbeRef | undefined {
  const q = squash(ref).replace(/^ST/, '').replace(/^REF/, '');
  if (!q) return undefined;
  return PROBE_REFS.find(r => (!brand || brand === 'other' || r.brand === brand) &&
    [r.ref, ...(r.aliases ?? [])].some(a => squash(a).replace(/^ST/, '') === q));
}

export type Confidence = 'high' | 'medium' | 'low';
export interface Candidate { ref: string; refId: string | null; brand: string | null; reason: string; confidence: Confidence; engravingMatch: boolean; movementCode: boolean }
export interface Check { kind: 'serial_year' | 'caliber' | 'no_kb' | 'brand'; level: 'risk' | 'ok' | 'info'; text: string; sources: { title: string; url: string }[] }
export interface Retake { part: Part; why: string; ja: string }
export interface IdentifyResult {
  /** What the photos show; only 'watch' gets the full watch analysis. */
  subject: Subject;
  /** One sentence for the top of the result card. */
  headline: string;
  /** Second line: what to do next / value hint. */
  valueNote: string;
  brand: string | null;
  collection: string | null;
  category: Category;
  movement: BrandResolution['movement'];
  brandBasis: BrandResolution['basis'];
  brandConflict: boolean;
  candidates: Candidate[];
  confidence: Confidence;
  era: { from: number; to: number } | null;
  /** Free-text search for a rough market price when no supported reference matched. */
  marketQuery: { brand: string; query: string; kind?: 'watch' | 'item'; line?: string } | null;
  engravings: ModelOutput['engravings'];
  features: ModelOutput['features'];
  quality: ModelOutput['quality'];
  checks: Check[];
  retake: Retake[];
}

const RETAKE: Record<string, Retake> = {
  Rolex: { part: 'lugs', why: 'Rolex 的型号刻在 12 点表耳之间，序列号在 6 点表耳之间，需要拆下表带才能看到。这是区分 5512/5513 这类外观几乎一样的型号、并核对年代的唯一可靠依据。', ja: '恐れ入りますが、ブレスレットを外してラグの間の刻印（型番とシリアル番号）を見せていただけますか？' },
  Omega: { part: 'caseback', why: 'Omega 的型号通常刻在底盖内侧，机芯号码在机芯上。需要店家开盖才能确认型号和机芯是否匹配。', ja: '恐れ入りますが、裏蓋の内側の刻印とムーブメントを見せていただけますか？' },
  Seiko: { part: 'caseback', why: 'Seiko 的型号（例如 6105-8110）和序列号刻在底盖外侧，拍清楚就能定型号和生产年月。', ja: '裏蓋の刻印（型番とシリアル番号）を撮影させていただけますか？' },
  'Grand Seiko': { part: 'caseback', why: 'Grand Seiko 的型号（例如 4520-8000）和序列号刻在底盖外侧，拍清楚就能定型号和生产年月。', ja: '裏蓋の刻印（型番とシリアル番号）を撮影させていただけますか？' },
};
const RETAKE_DIAL: Retake = { part: 'dial', why: '还认不出品牌。请正对表盘拍一张，避开反光，让表盘上的品牌字样或标志清楚。', ja: '文字盤を撮影させていただけますか？' };
const RETAKE_BACK: Retake = { part: 'caseback', why: '品牌认出来了，但还没读到型号。很多表的型号印在底盖上，拍清楚底盖能把结果从“系列”缩小到“具体型号”。', ja: '裏蓋の刻印を撮影させていただけますか？' };

const CATEGORY_ZH: Record<Category, string> = {
  vintage_collectible: '古董收藏表', luxury: '高端表', mid_range: '中档表', fashion: '时装表', mass_market: '大众日常表', smart: '智能表', unknown: '手表',
};
const CONF_RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };
const capAt = (c: Confidence, max: Confidence): Confidence => (CONF_RANK[c] > CONF_RANK[max] ? max : c);

type Seed = typeof seed;
const SRC = new Map((seed as Seed).sources.map(s => [s.id, s]));
const KB_REFS = (seed as Seed).references;

/** Rolex case serial → production year per source (sources disagree, so both are kept). */
export function rolexSerialYears(serial: string): { year: number; source: { title: string; url: string } }[] {
  const s = serial.toUpperCase().replace(/\s/g, '');
  const out: { year: number; source: { title: string; url: string } }[] = [];
  for (const srcId of ['src-bernard-serials', 'src-bobs-serials']) {
    const rows = (seed as Seed).serial_map.filter(r => r.source_id === srcId && r.brand_id === 'rolex');
    let year: number | undefined;
    if (/^\d{5,8}$/.test(s)) {
      const n = Number(s);
      for (const r of rows.filter(r => r.kind === 'case_serial_numeric').sort((a, b) => Number(a.serial_start) - Number(b.serial_start))) {
        if (Number(r.serial_start) <= n) year = r.year;
      }
    } else if (/^[A-Z]\d{6}$/.test(s)) {
      const hit = rows.filter(r => r.kind === 'case_serial_letter' && r.serial_start[0] === s[0]);
      if (hit.length) year = Math.min(...hit.map(r => r.year));
    }
    const src = SRC.get(srcId);
    if (year !== undefined && src) out.push({ year, source: { title: `${src.publisher}: ${src.title}`, url: src.url } });
  }
  return out;
}

function kbRefFor(r: ProbeRef) {
  return KB_REFS.find(k => squash(k.ref_no) === squash(r.ref) && k.id.startsWith(r.brand.toLowerCase()));
}

export function analyse(out: ModelOutput, parts: Part[] = []): IdentifyResult {
  const subject = out.subject ?? 'watch';
  if (subject !== 'watch') return notAWatch(out, subject);
  const res = resolveBrand(out);
  const brand = res.brand;
  const readText = out.engravings.map(e => squash(e.text)).join(' ');
  // Engraving evidence counts unless every photo was explicitly a dial shot (dials can print anything).
  const engravedPartGiven = parts.length === 0 || parts.some(p => p !== 'dial');
  const seen = new Set<string>();
  const candidates: Candidate[] = [];
  for (const c of out.candidates) {
    const sup = matchSupported(c.ref, brand);
    const key = sup ? refId(sup) : squash(c.ref);
    if (seen.has(key)) continue;
    seen.add(key);
    const digits = squash(sup?.ref ?? c.ref);
    const engravingMatch = digits.length >= 4 && readText.includes(digits);
    // A Seiko-style case code on a watch whose brand is not the movement maker is the movement/case code, not a model.
    const movementCode = CASE_CODE.test(c.ref.toUpperCase()) && !!res.movement?.maker && brandKey(res.movement.maker) !== brandKey(brand ?? '');
    let confidence: Confidence = !brand ? 'low' : engravingMatch && engravedPartGiven && !movementCode ? 'high' : 'medium';
    // No itemised brand mark: only an engraved, supported reference number can carry 'high'.
    if (res.conflict || (res.basis.length === 0 && !(engravingMatch && sup))) confidence = capAt(confidence, 'medium');
    candidates.push({ ref: sup?.ref ?? c.ref, refId: sup ? refId(sup) : null, brand: sup?.brand ?? brand, reason: c.reason, confidence, engravingMatch, movementCode });
  }
  // Real model numbers first, movement/case codes last.
  candidates.sort((x, y) => Number(x.movementCode) - Number(y.movementCode));
  const top = candidates.find(c => !c.movementCode);
  let confidence: Confidence = !brand ? 'low'
    : top ? top.confidence
    : res.basis.some(b => b.where === 'dial') ? 'medium' : 'low';
  if (res.conflict) confidence = capAt(confidence, 'medium');

  const checks: Check[] = [];
  const topRef = top?.refId ? PROBE_REFS.find(r => refId(r) === top.refId) : undefined;
  const kb = topRef ? kbRefFor(topRef) : undefined;
  // Serial → year, Rolex only (the only brand with a sourced serial table so far).
  if ((top?.brand ?? brand) === 'Rolex') {
    const serialRead = out.engravings.map(e => e.text.toUpperCase().replace(/\s/g, ''))
      .find(t => (/^\d{6,8}$/.test(t) || /^[A-Z]\d{6}$/.test(t)) && squash(t) !== squash(top?.ref ?? ''));
    if (serialRead) {
      const ys = rolexSerialYears(serialRead);
      if (ys.length) {
        const years = [...new Set(ys.map(y => y.year))];
        const label = years.length === 1 ? `${years[0]} 年` : `${Math.min(...years)}–${Math.max(...years)} 年（两个来源不一致）`;
        if (kb) {
          const inRange = ys.some(y => y.year >= kb.year_from - 1 && y.year <= kb.year_to + 1);
          checks.push({ kind: 'serial_year', level: inRange ? 'ok' : 'risk',
            text: inRange ? `序列号 ${serialRead} 对应约 ${label}，在 ${kb.ref_no} 的生产年份 ${kb.year_from}–${kb.year_to} 之内。`
              : `序列号 ${serialRead} 对应约 ${label}，不在 ${kb.ref_no} 的生产年份 ${kb.year_from}–${kb.year_to} 之内：可能是换壳、型号判断有误，或者刻印读错了，请对照实物核实。`,
            sources: [...ys.map(y => y.source), ...citeRef(kb.id)] });
        } else {
          checks.push({ kind: 'serial_year', level: 'info', text: `序列号 ${serialRead} 对应约 ${label}。这款的生产年份还没录入知识库，暂时不能比对。`, sources: ys.map(y => y.source) });
        }
      }
    }
  }
  // Caliber read on the movement vs the reference's sourced caliber list.
  if (kb?.caliber) {
    const allowed = kb.caliber.split('/').map(s => s.trim());
    const calRead = out.engravings.filter(e => /movement|机芯|caliber|cal/i.test(e.where)).map(e => e.text).join(' ');
    const found = calRead.match(/\b(\d{3,4})\b/g) ?? [];
    if (found.length) {
      const ok = found.some(f => allowed.includes(f));
      checks.push({ kind: 'caliber', level: ok ? 'ok' : 'risk',
        text: ok ? `机芯上读到 ${found.join('、')}，符合 ${kb.ref_no} 的机芯（${kb.caliber}）。`
          : `机芯上读到 ${found.join('、')}，不是 ${kb.ref_no} 应配的 ${kb.caliber}：可能换过机芯或型号判断有误，请核实。`,
        sources: citeRef(kb.id) });
    }
  }
  if (!kb && top && (top.refId || out.category === 'vintage_collectible')) checks.push({ kind: 'no_kb', level: 'info', text: '这款的表盘、表针、夜光等原装性资料还没录入知识库，下面只列出照片里看到的特征，不做判断。', sources: [] });

  if (res.note) checks.unshift({ kind: 'brand', level: 'info', text: res.note, sources: [] });
  else if (res.conflict && brand) checks.unshift({ kind: 'brand', level: 'risk', text: '照片里出现了不止一个品牌的字样或标志，这里按表盘上的为准，请对照实物再确认。', sources: [] });

  const retake: Retake[] = [];
  if (confidence !== 'high') {
    const r = RETAKE[top?.brand ?? brand ?? ''];
    if (!brand) retake.push(RETAKE_DIAL);
    else if (r && !parts.includes(r.part)) retake.push(r);
    else if (r) retake.push({ ...r, why: `已经有${PART_ZH[r.part]}照片，但没读出能确认型号的刻印。请靠近、避开反光再拍一张。${r.why}` });
    else if (!top && !['fashion', 'mass_market', 'smart'].includes(out.category ?? 'unknown')) {
      // Brand known, model not: the case back usually carries the model number.
      const backSeen = (out.brandEvidence ?? []).some(e => e.where === 'caseback') || out.engravings.some(e => /back|底盖|裏蓋/i.test(e.where));
      retake.push(backSeen ? { ...RETAKE_BACK, why: '底盖拍到了，但没读出型号。请靠近、避开反光再拍一张底盖刻印。' } : RETAKE_BACK);
    }
  }

  const category = out.category ?? 'unknown';
  const collection = out.collection ?? null;
  const mv = res.movement;
  const outsourced = !!(brand && mv?.maker && brandKey(mv.maker) !== brandKey(brand) && !brandKey(brand).includes(brandKey(mv.maker)));
  const mvText = mv && (mv.maker || mv.caliber)
    ? [mv.maker, mv.caliber, mv.type === 'quartz' ? '石英' : mv.type === 'automatic' ? '自动' : mv.type === 'manual' ? '手动上链' : ''].filter(Boolean).join(' ') + '机芯' + (outsourced ? '代工' : '')
    : '';
  let headline: string;
  if (!brand) headline = '还认不出品牌' + (mvText ? `（只读到 ${mvText.replace(/代工$/, '')}）` : '');
  else {
    const name = [brand, collection && !brandKey(collection).includes(brandKey(brand)) ? collection : null, top ? top.ref : null].filter(Boolean).join(' ');
    headline = `${name} ${CATEGORY_ZH[category]}` + (mvText ? `，${mvText}` : '');
  }
  let valueNote: string;
  if (!brand) valueNote = top ? `表盘上的品牌字样被遮住或看不清。外观像 ${top.ref}，但这只是推测。请正对表盘、避开指针遮挡再拍一张，认出品牌后才能给价格参考。` : '先补拍一张清楚的表盘，认出品牌后才能给价格参考。';
  else if (top?.refId) valueNote = '这款在支持估价的型号里：填上店铺标价，就能算带回加拿大的到手成本和值不值。';
  else if (category === 'fashion' || category === 'mass_market' || category === 'smart') valueNote = '不属于收藏级：这类表的二手价通常明显低于新表原价，买卖主要看品相和自己喜不喜欢。下面是 eBay 上相近挂牌价参考。';
  else valueNote = '下面是 eBay 上相近挂牌价参考；型号没有逐条核实，只能看大致区间。';

  const marketQuery = brand && !top?.refId
    ? { brand, kind: 'watch' as const, line: top && !top.movementCode ? top.ref : undefined, query: [collection && !brandKey(collection).includes(brandKey(brand)) ? collection : '', top && !top.movementCode ? top.ref : ''].filter(Boolean).join(' ') }
    : null;

  return {
    subject, headline, valueNote, brand, collection, category, movement: mv, brandBasis: res.basis, brandConflict: res.conflict,
    candidates, confidence, era: out.era, marketQuery,
    engravings: out.engravings, features: out.features, quality: out.quality, checks, retake,
  };
}

/** Photos that are not a watch: say so plainly instead of asking for a dial photo. */
function notAWatch(out: ModelOutput, subject: Subject): IdentifyResult {
  const none = subject === 'no_item';
  return {
    subject, brand: null, collection: null, category: 'unknown', movement: null, brandBasis: [], brandConflict: false,
    candidates: [], confidence: 'low', era: null, marketQuery: null,
    headline: none ? '照片里没有找到商品' : `这看起来是${SUBJECT_ZH[subject]}，不是手表`,
    valueNote: none ? '请把要看的商品放在画面中间，光线充足，再拍一张。' : '如果拍的就是手表，请正对表盘再拍一张。',
    engravings: out.engravings, features: out.features, quality: out.quality, checks: [],
    retake: none ? [{ part: 'other', why: '照片里没有看到商品。请把手表或衣物放在画面中间，光线充足，靠近一点再拍。', ja: '商品を撮影させていただけますか？' }] : [],
  };
}

function citeRef(kbId: string): { title: string; url: string }[] {
  const ids = new Set((seed as Seed).citations.filter(c => c.row_table === 'reference' && c.row_id === kbId).map(c => c.source_id));
  return [...ids].map(id => SRC.get(id)).filter((s): s is NonNullable<typeof s> => !!s).map(s => ({ title: `${s.publisher}: ${s.title}`, url: s.url }));
}

/**
 * Cross-check two independent model readings of the same photos. Small open models sometimes
 * "read" a brand that is not there (2026-12-11 live test: Rado, Nine West and Waterford on a
 * dial printed Vivienne Westwood). A brand is shown only when both readings agree; otherwise
 * the result says it is not sure and asks for a closer photo.
 */
export function crossCheck(a: IdentifyResult, b: IdentifyResult): IdentifyResult {
  if (a.subject !== 'watch' && b.subject !== 'watch') return a;
  if (a.subject !== 'watch' || b.subject !== 'watch') {
    const w = a.subject === 'watch' ? a : b;
    return { ...w, confidence: capAt(w.confidence, 'medium') };
  }
  const ka = a.brand ? brandKey(a.brand) : null, kb = b.brand ? brandKey(b.brand) : null;
  if (ka === kb) return a.brandBasis.length >= b.brandBasis.length ? a : b;
  const closer: Retake = { part: 'dial', why: '两次读取得到的品牌不一致。请靠近表盘、让表盘占满大半个画面、避开反光再拍一张。', ja: '文字盤を近くで撮影させていただけますか？' };
  if (ka && kb) {
    return {
      ...a, brand: null, confidence: 'low', candidates: [], marketQuery: null, brandBasis: [], brandConflict: true,
      headline: `品牌不确定：可能是 ${a.brand} 或 ${b.brand}`,
      valueNote: '照片里的品牌字样太小或反光，两次读取结果不同。靠近拍一张表盘，就能给出品牌和价格参考。',
      checks: [{ kind: 'brand', level: 'risk', text: `两次独立读取分别得到 ${a.brand} 和 ${b.brand}，不一致，所以这里不下结论。`, sources: [] }],
      retake: [closer],
    };
  }
  const one = ka ? a : b;
  return {
    ...one, confidence: 'low', marketQuery: null,
    headline: `可能是 ${one.brand}，还不确定`,
    valueNote: '两次读取里只有一次认出这个品牌，所以先不给价格。靠近拍一张表盘，让品牌字样清楚，就能确认。',
    checks: [{ kind: 'brand', level: 'risk', text: `只有一次读取认出了 ${one.brand}，另一次没认出品牌。请对照表盘上的字样确认，或靠近再拍一张。`, sources: [] }, ...one.checks],
    retake: one.retake.length ? one.retake : [closer],
  };
}
