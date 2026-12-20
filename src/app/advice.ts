/**
 * Plain-language buying advice (five tiers) and evidence-graded findings for the report.
 *
 * Evidence grades (shared with the front end):
 *  - verified: backed by a cited source (knowledge base row or traceable reference)
 *  - observed: read or seen in the user's photos
 *  - inferred: the model's or our estimate, no source
 *  - unknown:  cannot be determined; always carries a reason
 * Rule: a finding without sources can never be 'verified' (enforced in finding()).
 */
import type { IdentifyResult } from '../vision/identify';
import type { Verdict } from './verdict';

export type Evidence = 'verified' | 'observed' | 'inferred' | 'unknown';
export interface Source { title: string; url: string }
export interface Finding {
  key: 'subject' | 'brand' | 'collection' | 'reference' | 'movement' | 'era' | 'category' | 'authenticity' | 'serial' | 'caliber';
  label: string;
  value: string;
  evidence: Evidence;
  /** Why we say this (or why it is unknown). */
  basis: string;
  sources: Source[];
}

export function finding(f: Finding): Finding {
  if (f.evidence === 'verified' && f.sources.length === 0) return { ...f, evidence: 'inferred' };
  return f;
}

const CATEGORY_ZH: Record<string, string> = {
  vintage_collectible: '古董收藏表', luxury: '高端表', mid_range: '中档表', fashion: '时装表', mass_market: '大众日常表', smart: '智能表', unknown: '还不能判断',
};
const WHERE_ZH: Record<string, string> = { dial: '表盘', caseback: '底盖', crown: '表冠', clasp: '表扣', movement: '机芯', other: '其他位置' };

/** Build the identification findings, each with an evidence grade. Pure function of the result. */
export function findingsFor(r: IdentifyResult): Finding[] {
  const out: Finding[] = [];
  if (r.subject && r.subject !== 'watch') return out; // nothing identified yet: no rows to grade
  // Brand
  if (r.brand) {
    const basis = r.brandBasis.length
      ? '照片里读到：' + r.brandBasis.map(b => WHERE_ZH[b.where] + (b.kind === 'logo' ? '标志' : '字样') + (b.text ? `「${b.text}」` : '')).join('；')
      : '模型认出了品牌，但没有指出照片里具体哪个字样或标志。';
    const firm = r.brandBasis.length > 0 && !r.brandConflict && r.confidence !== 'low';
    out.push(finding({ key: 'brand', label: '品牌', value: r.brand, evidence: firm ? 'observed' : 'inferred', basis: firm ? basis : basis + ' 证据不够或有冲突，所以只算推测。', sources: [] }));
  } else {
    out.push({ key: 'brand', label: '品牌', value: '还不能确定', evidence: 'unknown', basis: r.brandConflict ? '两次独立读取得到的品牌不一致，或只读到机芯厂的编号。' : '照片里没有读到清楚的品牌字样或标志。', sources: [] });
  }
  if (r.collection) out.push(finding({ key: 'collection', label: '系列', value: r.collection, evidence: 'inferred', basis: '模型根据外观和字样判断，没有资料核对。', sources: [] }));
  const top = r.candidates.find(c => !c.movementCode);
  if (top) {
    out.push(finding({
      key: 'reference', label: '型号（Reference）', value: top.ref,
      evidence: top.engravingMatch ? 'observed' : 'inferred',
      basis: top.engravingMatch ? '照片里读到了这个编号的刻印。' : `模型推测：${top.reason || '外观相近'}。没有在照片里读到这个编号。`, sources: [],
    }));
  } else if (r.brand) {
    out.push({ key: 'reference', label: '型号（Reference）', value: '还不能确定', evidence: 'unknown', basis: '照片里没有读到型号编号，外观相近的型号可能有好几个。', sources: [] });
  }
  if (r.movement && (r.movement.maker || r.movement.caliber)) {
    const read = r.movement.caliber && r.engravings.some(e => e.text.toUpperCase().includes(r.movement!.caliber!));
    const outsourced = r.brand && r.movement.maker && r.movement.maker.toLowerCase() !== r.brand.toLowerCase();
    out.push(finding({
      key: 'movement', label: '机芯（Movement）', value: [r.movement.maker, r.movement.caliber].filter(Boolean).join(' ') + (outsourced ? '（代工）' : ''),
      evidence: read ? 'observed' : 'inferred',
      basis: (read ? '照片里读到了机芯或表壳编号。' : '模型根据字样推测。') + (outsourced ? '机芯厂只说明谁造的机芯，不代表表的品牌。' : ''), sources: [],
    }));
  }
  // Sourced checks from the knowledge base (serial → year, caliber match) are 'verified'.
  for (const c of r.checks) {
    if (c.kind === 'serial_year' || c.kind === 'caliber') {
      out.push(finding({ key: c.kind === 'serial_year' ? 'serial' : 'caliber', label: c.kind === 'serial_year' ? '序列号年份' : '机芯是否匹配', value: c.level === 'risk' ? '有疑点' : '符合资料', evidence: 'verified', basis: c.text, sources: c.sources }));
    }
  }
  if (r.era) out.push(finding({ key: 'era', label: '可能年代', value: `${r.era.from}–${r.era.to} 年`, evidence: 'inferred', basis: '模型根据外观风格估计，没有对照序列号或资料。', sources: [] }));
  out.push(finding({ key: 'category', label: '类别', value: CATEGORY_ZH[r.category] ?? r.category, evidence: r.category === 'unknown' ? 'unknown' : 'inferred', basis: r.category === 'unknown' ? '品牌和型号还没确定。' : '根据品牌和外观归类。', sources: [] }));
  out.push({ key: 'authenticity', label: '真伪', value: '照片不能确认', evidence: 'unknown', basis: '只凭照片无法确认真伪：表盘是否翻新、零件是否更换、机芯是否原装，都需要实物或开盖检查。贵重的表请找专业店实物鉴定。', sources: [] });
  return out;
}

export type Tier = 'worth_considering' | 'fair' | 'verify_first' | 'overpriced' | 'high_risk';
export const TIER_ZH: Record<Tier, string> = {
  worth_considering: '值得考虑', fair: '价格合理', verify_first: '需要进一步鉴定', overpriced: '价格偏高', high_risk: '风险较高，不建议',
};
export interface Advice { tier: Tier; label: string; reasons: string[]; position: 'below_p25' | 'p25_p75' | 'above_p75' | 'unknown'; askCad: number | null }

export interface AdviceInput {
  askCad: number | null;
  band: { n: number; p25?: number; median?: number; p75?: number } | null;
  /** True when the band is the same reference; false = similar listings only. */
  exact: boolean;
  confidence: 'high' | 'medium' | 'low';
  /** A sourced check found a mismatch (serial year, caliber). */
  sourcedRisk: boolean;
  kind?: 'watch' | 'item';
}

/** Above this median (CAD), a photo-only identification is not enough to buy without inspection. */
export const INSPECT_ABOVE_CAD = 1500;
const MIN_N = 4;

export function advise(i: AdviceInput): Advice {
  const ask = i.askCad;
  if (i.sourcedRisk) return { tier: 'high_risk', label: TIER_ZH.high_risk, reasons: ['照片里的编号和资料对不上（序列号年份或机芯不符），可能换过零件或拼装。'], position: 'unknown', askCad: ask };
  if (i.confidence === 'low') return { tier: 'verify_first', label: TIER_ZH.verify_first, reasons: [i.kind === 'item' ? '还没认准是什么品牌和款式，价格对比没有意义。先补拍领标或洗标，或请卖家告诉你品牌和款式。' : '还没认准是什么表，价格对比没有意义。先按提示补拍，或请店员告诉你品牌和型号。'], position: 'unknown', askCad: ask };
  const b = i.band;
  if (!b || b.n < MIN_N || b.p25 === undefined || b.p75 === undefined || b.median === undefined) {
    return { tier: 'verify_first', label: TIER_ZH.verify_first, reasons: [`市场上能对比的挂牌太少（${b?.n ?? 0} 条），判断不了价格高低。`], position: 'unknown', askCad: ask };
  }
  if (ask === null) return { tier: 'verify_first', label: '填入报价后判断', reasons: ['填入卖家报价，就能和市场价比较。'], position: 'unknown', askCad: null };
  const position: Advice['position'] = ask < b.p25 ? 'below_p25' : ask <= b.p75 ? 'p25_p75' : 'above_p75';
  const pct = Math.round((ask / b.median - 1) * 100);
  const vsMedian = pct === 0 ? '和挂牌价中位数差不多' : pct > 0 ? `比挂牌价中位数高约 ${pct}%` : `比挂牌价中位数低约 ${-pct}%`;
  const reasons = [`报价${vsMedian}（${i.exact ? '同款' : '相近款'}挂牌 ${b.n} 条）。`];
  if (!i.exact) reasons.push('对比的是相近款，不一定是同一型号，只能看大致区间。');
  const pricey = b.median >= INSPECT_ABOVE_CAD;
  if (position === 'above_p75') return { tier: 'overpriced', label: TIER_ZH.overpriced, reasons: [...reasons, '高于大多数挂牌，可以议价或多看几家。'], position, askCad: ask };
  if (pricey && i.confidence !== 'high') {
    return { tier: 'verify_first', label: TIER_ZH.verify_first, reasons: [...reasons, i.kind === 'item' ? '价格不低，而照片识别还没到“把握高”，买之前请核对吊牌、做工和五金细节，必要时找专业鉴定。' : '价格不低，而照片识别还没到“把握高”，买之前请实物核对型号和原装性。'], position, askCad: ask };
  }
  if (position === 'below_p25') {
    return { tier: 'worth_considering', label: TIER_ZH.worth_considering, reasons: [...reasons, i.kind === 'item' ? '低于大多数挂牌。明显便宜也可能有原因：请检查污渍、破损、尺码和标签是否完整。' : '低于大多数挂牌。明显便宜也可能有原因：请检查品相、走时和是否换过零件。'], position, askCad: ask };
  }
  return { tier: 'fair', label: TIER_ZH.fair, reasons: [...reasons, '落在大多数挂牌的价格范围内。'], position, askCad: ask };
}

/** Map the landed-cost quote's verdict (supported references) onto the same five tiers. */
export function tierFromVerdict(v: Verdict): Tier {
  if (v.call === 'AVOID') return 'high_risk';
  if (v.call === 'WAIT') return v.position === 'above_p75' ? 'overpriced' : 'verify_first';
  if (v.call === 'BUY') return 'worth_considering';
  return v.position === 'below_p25' || v.position === 'p25_median' ? 'worth_considering' : 'fair';
}
