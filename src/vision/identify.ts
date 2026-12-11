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

export const VISION_PROMPT = `You look at photos of one vintage wristwatch taken in a shop. Photos are labelled with the part they show.
Report only what is visible. Do not use memory of what a reference "should" look like to fill gaps.
Return ONLY a JSON object with these keys:
{"brand": "Rolex"|"Omega"|"Seiko"|"Grand Seiko"|"other"|null,
 "candidates": [{"ref": string, "reason": string}],
 "era": {"from": number, "to": number} | null,
 "engravings": [{"photo": number, "where": string, "text": string}],
 "features": [{"photo": number, "part": string, "observation": string}],
 "quality": [{"photo": number, "issue": string}]}
Rules:
- candidates: at most 3, best first. Give a reference number only if something in the photos supports it, and say what in "reason".
- engravings: copy exactly the numbers/letters you can read (between lugs, case back, movement, dial print). Do not guess unreadable characters; use "?" for them.
- features: short factual observations of dial text, hands, lume colour, bezel insert, crown, bracelet, movement finish. No verdict about originality.
- quality: glare, blur, cropped, too dark, or text too small to read.`;

export interface ModelOutput {
  brand: string | null;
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
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);
  const era = o.era && typeof o.era === 'object' ? (o.era as Record<string, unknown>) : null;
  return {
    brand: typeof o.brand === 'string' ? o.brand : null,
    candidates: arr(o.candidates, x => (str(x.ref) ? { ref: str(x.ref), reason: str(x.reason) } : null)).slice(0, 3),
    era: era && num(era.from) > 1900 && num(era.to) >= num(era.from) ? { from: num(era.from), to: num(era.to) } : null,
    engravings: arr(o.engravings, x => (str(x.text) ? { photo: num(x.photo), where: str(x.where), text: str(x.text) } : null)).slice(0, 20),
    features: arr(o.features, x => (str(x.observation) ? { photo: num(x.photo), part: str(x.part), observation: str(x.observation) } : null)).slice(0, 20),
    quality: arr(o.quality, x => (str(x.issue) ? { photo: num(x.photo), issue: str(x.issue) } : null)).slice(0, 10),
  };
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
export interface Candidate { ref: string; refId: string | null; brand: string | null; reason: string; confidence: Confidence; engravingMatch: boolean }
export interface Check { kind: 'serial_year' | 'caliber' | 'no_kb'; level: 'risk' | 'ok' | 'info'; text: string; sources: { title: string; url: string }[] }
export interface Retake { part: Part; why: string; ja: string }
export interface IdentifyResult {
  brand: string | null;
  candidates: Candidate[];
  confidence: Confidence;
  era: { from: number; to: number } | null;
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

export function analyse(out: ModelOutput, parts: Part[]): IdentifyResult {
  const brand = out.brand && out.brand !== 'other' ? out.brand : null;
  const readText = out.engravings.map(e => squash(e.text)).join(' ');
  const engravedPartGiven = parts.some(p => p === 'lugs' || p === 'caseback' || p === 'movement');
  const seen = new Set<string>();
  const candidates: Candidate[] = [];
  for (const c of out.candidates) {
    const sup = matchSupported(c.ref, brand);
    const key = sup ? refId(sup) : squash(c.ref);
    if (seen.has(key)) continue;
    seen.add(key);
    const digits = squash(sup?.ref ?? c.ref);
    const engravingMatch = digits.length >= 4 && readText.includes(digits);
    const confidence: Confidence = !brand ? 'low' : engravingMatch && engravedPartGiven ? 'high' : 'medium';
    candidates.push({ ref: sup?.ref ?? c.ref, refId: sup ? refId(sup) : null, brand: sup?.brand ?? brand, reason: c.reason, confidence, engravingMatch });
  }
  const top = candidates[0];
  const confidence: Confidence = top ? top.confidence : 'low';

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
  if (!kb && top) checks.push({ kind: 'no_kb', level: 'info', text: '这款的表盘、表针、夜光等原装性资料还没录入知识库，下面只列出照片里看到的特征，不做判断。', sources: [] });

  const retake: Retake[] = [];
  if (confidence !== 'high') {
    const r = RETAKE[top?.brand ?? brand ?? ''];
    if (r && !parts.includes(r.part)) retake.push(r);
    else if (r) retake.push({ ...r, why: `已经有${PART_ZH[r.part]}照片，但没读出能确认型号的刻印。请靠近、避开反光再拍一张。${r.why}` });
    else retake.push({ part: 'dial', why: '还认不出品牌。请正对表盘拍，让品牌字样清楚。', ja: '文字盤を撮影させていただけますか？' });
  }
  return { brand, candidates, confidence, era: out.era, engravings: out.engravings, features: out.features, quality: out.quality, checks, retake };
}

function citeRef(kbId: string): { title: string; url: string }[] {
  const ids = new Set((seed as Seed).citations.filter(c => c.row_table === 'reference' && c.row_id === kbId).map(c => c.source_id));
  return [...ids].map(id => SRC.get(id)).filter((s): s is NonNullable<typeof s> => !!s).map(s => ({ title: `${s.publisher}: ${s.title}`, url: s.url }));
}
