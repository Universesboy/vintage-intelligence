/**
 * Buying call, PRD §2.7 (first version, to be calibrated in phase 3).
 * Originality is not checked yet (no photo step), so BUY is never returned:
 * the best a price alone can earn is NEGOTIATE with "price supports buying" noted.
 */
export type Call = 'BUY' | 'NEGOTIATE' | 'WAIT' | 'AVOID';

export interface VerdictInput {
  exactCount: number;
  p25?: number;
  median?: number;
  p75?: number;
  landedCad: number;
  originality: 'unchecked' | 'no_issues' | 'core_doubt';
}

export interface Verdict { call: Call; reasons: string[]; position: 'below_p25' | 'p25_median' | 'median_p75' | 'above_p75' | 'unknown' }

export const MIN_SAMPLE = 5;

export function verdict(v: VerdictInput): Verdict {
  if (v.originality === 'core_doubt') return { call: 'AVOID', reasons: ['核心部件原装性存疑'], position: 'unknown' };
  if (v.exactCount < MIN_SAMPLE || v.median === undefined || v.p25 === undefined || v.p75 === undefined) {
    return { call: 'WAIT', reasons: [`完全同款挂牌只有 ${v.exactCount} 条，少于 ${MIN_SAMPLE} 条，样本不足`], position: 'unknown' };
  }
  const pos: Verdict['position'] = v.landedCad < v.p25 ? 'below_p25' : v.landedCad <= v.median ? 'p25_median' : v.landedCad <= v.p75 ? 'median_p75' : 'above_p75';
  if (pos === 'above_p75') return { call: 'WAIT', reasons: ['到手成本高于同款挂牌价的 P75'], position: pos };
  if (pos === 'median_p75') return { call: 'NEGOTIATE', reasons: ['到手成本在同款挂牌价中位数到 P75 之间，有议价空间'], position: pos };
  if (v.originality === 'no_issues') return { call: 'BUY', reasons: ['到手成本不高于同款挂牌价中位数，原装性未发现问题'], position: pos };
  return {
    call: 'NEGOTIATE',
    reasons: ['到手成本不高于同款挂牌价中位数，价格本身支持购买', '原装性还没有检查（拍照识别尚未上线），所以不给 BUY；请先实物检查表盘、表针、机芯'],
    position: pos,
  };
}
