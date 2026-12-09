/**
 * Landed cost: what a Canadian resident actually pays for a watch bought in a Japanese shop
 * and carried home. Every line carries the rule source so the report can show where it came from.
 * Rules live in rules/tax/*.json (effective dates + official sources); nothing is hard-coded here.
 */
import jp from '../../rules/tax/jp-tax-free.json';
import ca from '../../rules/tax/ca-customs.json';
import { convert, type FxTable } from '../fx/ecb';

export type Province = keyof typeof ca.gst_hst_by_province;
export type TripLength = 'under_24h' | '24_to_48h' | '48h_plus';

export interface LandedInput {
  shopPriceJpyInclTax: number;
  /** ISO country of manufacture (e.g. CH for Rolex/Omega, JP for Seiko). Decides the duty rate. */
  originCountry: string;
  province: Province;
  trip: TripLength;
  /** Claim the Japanese consumption-tax refund (registered tax-free shop, eligible traveller). */
  claimJpRefund: boolean;
  /** Other goods already using the personal exemption on this trip, CAD. */
  otherGoodsCad?: number;
  /** Optional service/overhaul estimate the user enters; never invented by the system. */
  serviceEstimateCad?: number | null;
}

export interface CostLine { label: string; cad: number | null; note: string; source?: string }

export interface LandedResult {
  fxDate: string;
  lines: CostLine[];
  /** Total assuming preferential (free) duty is granted for the origin. */
  totalPreferentialCad: number;
  /** Total if preferential treatment is refused and MFN applies. Equal when origin has no preference. */
  totalMfnCad: number;
  warnings: string[];
}

const round = (n: number) => Math.round(n * 100) / 100;

export function landedCost(i: LandedInput, fx: FxTable): LandedResult {
  const warnings: string[] = [];
  const lines: CostLine[] = [];
  const toCad = (jpy: number) => convert(jpy, 'JPY', 'CAD', fx);

  // 1. Shop price (tax-inclusive) and Japanese refund
  const rate = jp.consumption_tax_rate;
  const exclTaxJpy = i.shopPriceJpyInclTax / (1 + rate);
  const taxJpy = i.shopPriceJpyInclTax - exclTaxJpy;
  lines.push({ label: '店铺报价（含日本消费税）', cad: round(toCad(i.shopPriceJpyInclTax)), note: `${i.shopPriceJpyInclTax.toLocaleString()} JPY，ECB ${fx.date}` });

  let refundCad = 0;
  if (i.claimJpRefund) {
    if (exclTaxJpy < jp.min_purchase_excl_tax_jpy_same_store_same_day) {
      warnings.push('未达到日本免税最低金额（同店同日不含税 5,000 日元）');
    } else {
      refundCad = toCad(taxJpy);
      const feeNote = jp.refund_agent_fee_rate === null ? '代理退税手续费未知，实际到手可能更少' : `扣除手续费 ${jp.refund_agent_fee_rate * 100}%`;
      if (jp.refund_agent_fee_rate) refundCad *= 1 - jp.refund_agent_fee_rate;
      lines.push({ label: '日本消费税退税（离境后）', cad: round(-refundCad), note: `10% 消费税；${feeNote}`, source: jp.sources[0]!.url });
      warnings.push('退税需离境时办理，且同一收据的物品须全部随身带出');
    }
  }
  const paidCad = toCad(i.shopPriceJpyInclTax) - refundCad;

  // 2. Canadian value for duty: price actually paid, net of refund
  const valueCad = paidCad;
  const exemption = ca.personal_exemption_cad[i.trip];
  const other = i.otherGoodsCad ?? 0;
  let dutiableCad: number;
  if (i.trip === '48h_plus') {
    dutiableCad = Math.max(0, valueCad + other - exemption) - Math.max(0, other - exemption);
  } else if (i.trip === '24_to_48h') {
    dutiableCad = valueCad + other > exemption ? valueCad : 0;
  } else {
    dutiableCad = valueCad;
  }
  lines.push({ label: '应税价值（扣除个人免税额后）', cad: round(dutiableCad), note: `行程 ${i.trip}，免税额 ${exemption} CAD`, source: ca.sources[2]!.url });

  // 3. Duty by origin
  const pref = (ca.preferential_free_by_origin as Record<string, string>)[i.originCountry.toUpperCase()];
  const dutyPref = pref ? 0 : dutiableCad * ca.mfn_rate;
  const dutyMfn = dutiableCad * ca.mfn_rate;
  lines.push({
    label: '加拿大关税',
    cad: round(dutyPref),
    note: pref
      ? `原产 ${i.originCountry} 适用 ${pref} 零关税；若原产地未被认可则为 MFN 5% = ${round(dutyMfn)} CAD`
      : `原产 ${i.originCountry} 无优惠税率，MFN 5%`,
    source: ca.sources[0]!.url,
  });
  if (pref) warnings.push('优惠零关税可能需要原产地证明，否则按 5% 计（报告同时显示两种情况）');

  // 4. GST/HST on (dutiable value + duty)  — base is an assumption, see rules notes
  const gstRate = ca.gst_hst_by_province[i.province];
  const gstPref = (dutiableCad + dutyPref) * gstRate;
  const gstMfn = (dutiableCad + dutyMfn) * gstRate;
  lines.push({ label: `GST/HST（${i.province} ${gstRate * 100}%）`, cad: round(gstPref), note: '税基假设为应税价值 + 关税（待核实）', source: ca.sources[4]!.url });
  if (['BC', 'MB', 'SK', 'QC'].includes(i.province)) warnings.push('该省 PST/QST 尚未计入（待核实 CBSA 是否代收）');

  // 5. Service estimate (user-provided only)
  if (i.serviceEstimateCad != null) {
    lines.push({ label: '保养/维修预估（用户输入）', cad: round(i.serviceEstimateCad), note: '由用户或表店报价提供' });
  } else {
    lines.push({ label: '保养/维修预估', cad: null, note: '未提供：不计入合计' });
  }

  const service = i.serviceEstimateCad ?? 0;
  return {
    fxDate: fx.date,
    lines,
    totalPreferentialCad: round(paidCad + dutyPref + gstPref + service),
    totalMfnCad: round(paidCad + dutyMfn + gstMfn + service),
    warnings,
  };
}
