// Real example with today's ECB rate: Rolex (Swiss) at 450,000 JPY in an Osaka shop, Yukon resident, trip 48h+.
import { fetchEcbDaily } from '../src/fx/ecb';
import { landedCost } from '../src/cost/landed';
fetchEcbDaily().then(fx => {
  const r = landedCost({ shopPriceJpyInclTax: 450_000, originCountry: 'CH', province: 'YT', trip: '48h_plus', claimJpRefund: true }, fx);
  for (const l of r.lines) console.log(`${l.label.padEnd(24)} ${l.cad === null ? '—' : l.cad.toFixed(2).padStart(10)} CAD  ${l.note}`);
  console.log(`合计（优惠关税）${r.totalPreferentialCad} CAD；合计（若按 MFN）${r.totalMfnCad} CAD；汇率 ECB ${r.fxDate}`);
  console.log('提醒：' + r.warnings.join('；'));
});
