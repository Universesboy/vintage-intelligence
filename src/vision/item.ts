/**
 * Clothing, shoes and bags: second-stage reading after the watch prompt says the photo is not a watch.
 * Honest scope (instruction 2026-12-19, batch 3): brand from labels/logos, item type, visible
 * materials and condition, dating CLUES only, and similar listings on eBay. No authenticity verdict.
 *
 * Dating clues with an official source:
 *  - Care label present: the US Care Labeling Rule was promulgated on 1971-12-16 (36 FR 23883),
 *    so a permanent care label suggests a garment made for the US market after that. Only a clue:
 *    other countries had other rules and labels get added or replaced.
 *  - RN number: a US Registered Identification Number identifies the company, not the year; the
 *    owner can be looked up in the FTC database. RNs stay in use for decades, so no year is derived.
 */
import type { ModelOutput, IdentifyResult, Subject } from './identify';
import { qualityZh, SUBJECT_ZH } from './identify';
import { finding, type Finding } from '../app/advice';

export const ITEM_PROMPT = `You look at 1–4 photos of ONE clothing item, pair of shoes, or bag. Photos are numbered.
Report only what is visible or readable. Do not guess a brand from style alone.

Return ONLY a JSON object:
{"subject": "clothing"|"shoes"|"bag"|"other_item",
 "brand": string|null,
 "brandEvidence": [{"photo": number, "where": "neck_label"|"care_label"|"logo"|"hardware"|"insole"|"other", "text": string, "brand": string|null}],
 "itemType": string,            // short English noun phrase for search, e.g. "denim trucker jacket", "leather loafers", "shoulder bag"
 "itemTypeZh": string,          // the same item type in simplified Chinese, e.g. "牛仔夹克"
 "line": string|null,           // model or line name only if printed/clearly identifiable, e.g. "501", "Speedy 30", "Air Max 90"
 "materials": [{"text": string, "fromLabel": boolean}],   // fromLabel=true only when read on a label
 "labels": {"careLabel": boolean, "rn": string|null, "madeIn": string|null, "sizeTag": string|null, "otherText": [string]},
 "condition": [{"photo": number, "observation": string}], // stains, holes, fading, pilling, sole wear, scuffs, corner wear
 "eraGuess": {"from": number, "to": number} | null,      // your estimate from style and label design
 "eraReasons": [string],
 "authenticityNotes": [string],  // observations only (stitching, logo font, hardware engraving); no verdict
 "quality": [{"photo": number, "issue": "glare"|"blur"|"cropped"|"too_dark"|"text_too_small"}]}
Rules:
- rn: copy exactly as printed after "RN" (digits only). null if not visible.
- Language: the reader is a beginner who reads Chinese. Write condition.observation, eraReasons and authenticityNotes in simplified Chinese.
  brandEvidence.text and materials with fromLabel=true are copied exactly as printed on the label (any language), with no description added.
  materials seen but not on a label: simplified Chinese.
- authenticityNotes: what you see only. Do not say a number or address "matches" or "is consistent with" any registry or record; you cannot check one.
- If no brand name or logo is readable, set brand to null and say what you see in brandEvidence.`;

export interface ItemOutput {
  subject: Subject;
  brand: string | null;
  brandEvidence: { photo: number; where: string; text: string; brand: string | null }[];
  itemType: string;
  itemTypeZh: string;
  line: string | null;
  materials: { text: string; fromLabel: boolean }[];
  labels: { careLabel: boolean; rn: string | null; madeIn: string | null; sizeTag: string | null; otherText: string[] };
  condition: { photo: number; observation: string }[];
  eraGuess: { from: number; to: number } | null;
  eraReasons: string[];
  authenticityNotes: string[];
  quality: { photo: number; issue: string }[];
}

export function parseItemOutput(raw: unknown): ItemOutput | null {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    const m = raw.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try { obj = JSON.parse(m[0]); } catch { return null; }
  }
  if (!obj || typeof obj !== 'object') return null;
  const o = obj as Record<string, unknown>;
  const str = (v: unknown, n = 200) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  const opt = (v: unknown) => { const s = str(v); return s && !/^(null|none|unknown|n\/a)$/i.test(s) ? s : null; };
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);
  const arr = <T>(v: unknown, f: (x: Record<string, unknown>) => T | null): T[] =>
    Array.isArray(v) ? v.filter(x => x && typeof x === 'object').map(x => f(x as Record<string, unknown>)).filter((x): x is T => x !== null) : [];
  const strs = (v: unknown) => (Array.isArray(v) ? v.map(x => str(x)).filter(Boolean).slice(0, 8) : []);
  const lab = (o.labels && typeof o.labels === 'object' ? o.labels : {}) as Record<string, unknown>;
  const era = o.eraGuess && typeof o.eraGuess === 'object' ? (o.eraGuess as Record<string, unknown>) : null;
  const subj = ['clothing', 'shoes', 'bag', 'other_item'].includes(o.subject as string) ? (o.subject as Subject) : 'other_item';
  const rn = opt(lab.rn)?.replace(/\D/g, '') || null;
  return {
    subject: subj,
    brand: opt(o.brand),
    brandEvidence: arr(o.brandEvidence, x => (str(x.text) || opt(x.brand) ? { photo: num(x.photo), where: str(x.where, 20) || 'other', text: str(x.text), brand: opt(x.brand) } : null)).slice(0, 10),
    itemType: str(o.itemType, 60),
    itemTypeZh: str(o.itemTypeZh, 30),
    line: opt(o.line),
    materials: arr(o.materials, x => (str(x.text) ? { text: str(x.text, 80), fromLabel: x.fromLabel === true } : null)).slice(0, 6),
    labels: { careLabel: lab.careLabel === true, rn: rn && rn.length >= 3 && rn.length <= 7 ? rn : null, madeIn: opt(lab.madeIn), sizeTag: opt(lab.sizeTag), otherText: strs(lab.otherText) },
    condition: arr(o.condition, x => (str(x.observation) ? { photo: num(x.photo), observation: str(x.observation) } : null)).slice(0, 10),
    eraGuess: era && num(era.from) > 1850 && num(era.to) >= num(era.from) ? { from: num(era.from), to: num(era.to) } : null,
    eraReasons: strs(o.eraReasons),
    authenticityNotes: strs(o.authenticityNotes),
    quality: arr(o.quality, x => (str(x.issue) ? { photo: num(x.photo), issue: qualityZh(str(x.issue)) } : null)).slice(0, 10),
  };
}

export const CARE_RULE_SOURCE = { title: 'Federal Register 65 FR 47261（2000-08-02）：Care Labeling Rule 于 1971-12-16 颁布', url: 'https://www.govinfo.gov/content/pkg/FR-2000-08-02/html/00-19491.htm' };
export const RN_SOURCE = { title: 'FTC：Registered Identification Number（RN）数据库', url: 'https://www.ftc.gov/business-guidance/industry/registered-identification-number-database' };

const WHERE_ZH: Record<string, string> = { neck_label: '领标', care_label: '洗标', logo: '标志', hardware: '五金件', insole: '鞋垫', other: '其他位置' };
const brandKey = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^a-z0-9぀-ヿ一-鿿]+/g, '');

export interface ItemDetails {
  itemType: string;
  line: string | null;
  materials: ItemOutput['materials'];
  labels: ItemOutput['labels'];
  condition: ItemOutput['condition'];
  authenticityNotes: string[];
}

export type ItemResult = IdentifyResult & { item: ItemDetails; findings: Finding[] };

/** Rule layer for items: brand only from a readable label or logo; era only as clues. */
export function analyseItem(o: ItemOutput): ItemResult {
  const marks = o.brandEvidence.filter(e => e.brand);
  const brand = o.brand && marks.some(m => brandKey(m.brand!) === brandKey(o.brand!)) ? o.brand : marks[0]?.brand ?? null;
  const basis = brand ? marks.filter(m => brandKey(m.brand!) === brandKey(brand)) : [];
  const kind = SUBJECT_ZH[o.subject];
  const confidence: IdentifyResult['confidence'] = !brand ? 'low' : basis.length && o.line ? 'medium' : basis.length ? 'medium' : 'low';
  const name = [brand, o.line].filter(Boolean).join(' ');
  const typeZh = o.itemTypeZh || o.itemType || kind;
  const headline = brand ? `${name} ${typeZh}` : `${typeZh}，还认不出品牌`;
  const valueNote = brand
    ? '下面是 eBay 多个国家站点上的相近挂牌价。服装很难确认是不是同一款，请把它当作大致区间。'
    : '请拍清楚领标、洗标或标志，认出品牌后才能查价格。';

  const findings: Finding[] = [];
  findings.push(brand
    ? finding({ key: 'brand', label: '品牌', value: brand, evidence: basis.length ? 'observed' : 'inferred', basis: basis.length ? '照片里读到：' + basis.map(b => (WHERE_ZH[b.where] ?? b.where) + (b.text ? `「${b.text}」` : '')).join('；') : '模型认出了品牌，但没指出照片里哪个标签或标志。', sources: [] })
    : { key: 'brand', label: '品牌', value: '还不能确定', evidence: 'unknown', basis: '照片里没有读到清楚的品牌标签或标志。', sources: [] });
  if (o.line) findings.push(finding({ key: 'reference', label: '款式 / 系列', value: o.line, evidence: o.labels.otherText.some(t => t.toLowerCase().includes(o.line!.toLowerCase())) ? 'observed' : 'inferred', basis: '根据标签文字或外观判断。', sources: [] }));
  findings.push(finding({ key: 'category', label: '类别', value: typeZh, evidence: 'inferred', basis: '根据外观判断。', sources: [] }));
  const labelMat = o.materials.filter(m => m.fromLabel), seenMat = o.materials.filter(m => !m.fromLabel);
  if (labelMat.length) findings.push(finding({ key: 'collection', label: '材质（洗标）', value: labelMat.map(m => m.text).join('、'), evidence: 'observed', basis: '从洗标上读到的成分。', sources: [] }));
  else if (seenMat.length) findings.push(finding({ key: 'collection', label: '材质', value: seenMat.map(m => m.text).join('、'), evidence: 'inferred', basis: '从外观推测，没有读到洗标。拍一张洗标可以确认。', sources: [] }));
  if (o.labels.careLabel) findings.push(finding({ key: 'era', label: '年代线索：洗涤标签', value: '有洗涤说明标签', evidence: 'verified', basis: '美国的服装洗涤标签规定于 1971 年 12 月颁布，所以有洗涤标签通常说明是 1970 年代以后为美国市场生产的。这只是线索：其他国家规定不同，标签也可能后加。', sources: [CARE_RULE_SOURCE] }));
  if (o.labels.rn) findings.push(finding({ key: 'serial', label: '年代线索：RN 编号', value: 'RN ' + o.labels.rn, evidence: 'observed', basis: 'RN 是美国给服装公司的注册号，可以在 FTC 数据库查到是哪家公司。它不能直接说明年份，一个 RN 可以用几十年。', sources: [RN_SOURCE] }));
  if (o.eraGuess) findings.push(finding({ key: 'era', label: '可能年代', value: `${o.eraGuess.from}–${o.eraGuess.to} 年`, evidence: 'inferred', basis: 'AI 根据款式和标签设计估计' + (o.eraReasons.length ? '：' + o.eraReasons.join('；') : '') + '。没有资料核对。', sources: [] }));
  if (o.labels.madeIn) findings.push(finding({ key: 'movement', label: '产地', value: o.labels.madeIn, evidence: 'observed', basis: '标签上读到的产地。', sources: [] }));
  findings.push({ key: 'authenticity', label: '真伪', value: '照片不能确认', evidence: 'unknown', basis: '服装、鞋、包的仿品判断需要看吊牌、缝线、五金刻字等细节的实物，这里不下结论。' + (o.authenticityNotes.length ? ' 照片里值得留意：' + o.authenticityNotes.join('；') + '。' : ''), sources: [] });

  const retake: IdentifyResult['retake'] = [];
  if (!brand) retake.push({ part: 'other', why: '请拍清楚领标（后领内侧）或品牌标志，这是认出品牌的唯一可靠依据。', ja: 'タグを撮影させていただけますか？' });
  else if (!o.labels.careLabel && !labelMat.length) retake.push({ part: 'other', why: '再拍一张洗标（通常在侧缝或后领），能读到材质、产地和年代线索。', ja: '洗濯表示のタグを見せていただけますか？' });

  const query = [o.line, o.itemType].filter(Boolean).join(' ').slice(0, 80).replace(/[^\p{L}\p{N} .&'\-\/]/gu, ' ').trim();
  return {
    subject: o.subject, headline, valueNote, brand, collection: o.line, category: 'unknown', movement: null,
    brandBasis: [], brandConflict: false, candidates: [], confidence, era: o.eraGuess,
    marketQuery: brand ? { brand, query, kind: 'item', line: o.line ?? undefined } : null,
    engravings: [], features: o.condition.map(c => ({ photo: c.photo, part: '成色', observation: c.observation })), quality: o.quality,
    checks: [], retake,
    item: { itemType: o.itemType, line: o.line, materials: o.materials, labels: o.labels, condition: o.condition, authenticityNotes: o.authenticityNotes },
    findings,
  };
}

export const ITEM_SUBJECTS: Subject[] = ['clothing', 'shoes', 'bag'];
export type { ModelOutput };
