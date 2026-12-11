/**
 * Week-0 data probe (phase1 doc §7 step 0 / §8.2).
 * Question: do legal asking-price sources (eBay Browse + Rakuten) give >= 5 EXACT matches
 * for >= 60% of tier-A references? If not, change the price module before building UI.
 *
 * Usage:
 *   EBAY_CLIENT_ID=... EBAY_CLIENT_SECRET=... RAKUTEN_APP_ID=... RAKUTEN_ACCESS_KEY=... npm run probe
 *   Either source may be omitted; the report says which sources ran.
 * Output: out/probe-<date>.json (aggregates only; PROBE_RAW=1 also writes out-raw/ for a local audit) and out/probe-<date>.md (summary table).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { PROBE_REFS, type ProbeRef } from '../src/kb/probe-references';
import { classify, priceStats, type MatchLevel } from '../src/match/classify';
import { ebayCategorySuggest, ebaySearch, type EbayCreds, type PriceObservation } from '../src/connectors/ebay';
import { rakutenSearch, type RakutenCreds } from '../src/connectors/rakuten';
import { yahooShoppingSearch } from '../src/connectors/yahoo-shopping';
import { convert, fetchEcbDaily } from '../src/fx/ecb';

const EBAY_MARKETS = ['EBAY_US', 'EBAY_GB', 'EBAY_DE', 'EBAY_AU', 'EBAY_CA'];
const GATE_MIN_EXACT = 5;
const GATE_SHARE = 0.6;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const ebay: EbayCreds | null = process.env.EBAY_CLIENT_ID && process.env.EBAY_CLIENT_SECRET
  ? { clientId: process.env.EBAY_CLIENT_ID, clientSecret: process.env.EBAY_CLIENT_SECRET } : null;
const rakuten: RakutenCreds | null = process.env.RAKUTEN_APP_ID && process.env.RAKUTEN_ACCESS_KEY
  ? { applicationId: process.env.RAKUTEN_APP_ID, accessKey: process.env.RAKUTEN_ACCESS_KEY, referer: process.env.RAKUTEN_REFERER } : null;
const yahooAppId = process.env.YAHOO_CLIENT_ID ?? null;
const LIMIT_REFS = Number(process.env.PROBE_LIMIT || PROBE_REFS.length);

interface Row { ref: ProbeRef; obs: Array<PriceObservation & { level: MatchLevel; reasons: string[] }>; errors: string[] }

async function main() {
  if (!ebay && !rakuten && !yahooAppId) {
    console.error('No credentials set. Need EBAY_CLIENT_ID/EBAY_CLIENT_SECRET, RAKUTEN_APP_ID/RAKUTEN_ACCESS_KEY and/or YAHOO_CLIENT_ID.');
    process.exit(2);
  }
  const fx = await fetchEcbDaily();
  let watchCat: string | undefined;
  if (ebay) {
    // Verify the wristwatch category id via Taxonomy instead of trusting a remembered number.
    const cats = await ebayCategorySuggest(ebay, '0', 'rolex submariner wristwatch');
    watchCat = cats.find(c => /wristwatch/i.test(c.categoryName))?.categoryId;
    console.log(`eBay wristwatch category: ${watchCat ?? 'not found, searching without category'}`);
  }

  const rows: Row[] = [];
  for (const ref of PROBE_REFS.slice(0, LIMIT_REFS)) {
    const row: Row = { ref, obs: [], errors: [] };
    const family = PROBE_REFS.filter(r => r.family === ref.family);
    const seen = new Set<string>();
    const add = (o: PriceObservation) => {
      const key = `${o.source}:${o.itemId}`;
      if (seen.has(key)) return;
      seen.add(key);
      const c = classify(o.title, ref, family);
      row.obs.push({ ...o, level: c.level, reasons: c.reasons });
    };
    if (ebay) {
      for (const m of EBAY_MARKETS) {
        try {
          const r = await ebaySearch(ebay, { q: `${ref.brand} ${ref.ref}`, marketplace: m, categoryId: watchCat, includeAuctions: true });
          r.items.forEach(add);
        } catch (e) { row.errors.push(String(e)); }
        await sleep(250);
      }
    }
    if (rakuten) {
      for (let page = 1; page <= 3; page++) {
        try {
          const r = await rakutenSearch(rakuten, { keyword: `${ref.jaBrand} ${ref.ref}`, page });
          r.items.forEach(add);
          if (page >= r.pageCount) break;
        } catch (e) { row.errors.push(String(e)); break; }
        await sleep(1100);
      }
    }
    if (yahooAppId) {
      for (const start of [1, 51]) {
        try {
          const r = await yahooShoppingSearch(yahooAppId, { query: `${ref.jaBrand} ${ref.ref}`, start, results: 50 });
          r.items.forEach(add);
          if (start + 50 > r.total) break;
        } catch (e) { row.errors.push(String(e)); break; }
        await sleep(1100);
      }
    }
    rows.push(row);
    const ex = row.obs.filter(o => o.level === 'exact').length;
    console.log(`${ref.brand} ${ref.ref}: ${row.obs.length} listings, exact ${ex}${row.errors.length ? `, errors ${row.errors.length}` : ''}`);
  }

  // Summaries
  const summary = rows.map(r => {
    const by = (l: MatchLevel) => r.obs.filter(o => o.level === l);
    const exactCad = by('exact').map(o => convert(o.amount, o.currency, 'CAD', fx));
    const st = priceStats(exactCad);
    const bySource = (s: string) => by('exact').filter(o => o.source === s).length;
    return {
      brand: r.ref.brand, family: r.ref.family, ref: r.ref.ref,
      total: r.obs.length, exact: st.n, exactDropped: st.dropped, near: by('near').length,
      similar: by('similar').length, excluded: by('excluded').length,
      exactEbay: bySource('ebay'), exactRakuten: bySource('rakuten'), exactYahoo: bySource('yahoo_shopping'),
      p25Cad: st.p25, medianCad: st.median, p75Cad: st.p75,
      passes: st.n >= GATE_MIN_EXACT, errors: r.errors,
    };
  });
  const passed = summary.filter(s => s.passes).length;
  const share = passed / summary.length;
  const verdict = share >= GATE_SHARE ? 'PASS' : 'FAIL';

  const date = new Date().toISOString().slice(0, 10);
  mkdirSync('out', { recursive: true });
  // Only aggregates are kept: eBay API License §8.1 forbids storing listing content beyond 6 h.
  writeFileSync(`out/probe-${date}.json`, JSON.stringify({ date, fxDate: fx.date, sources: { ebay: !!ebay, rakuten: !!rakuten, yahoo: !!yahooAppId }, ebayMarkets: EBAY_MARKETS, watchCat, summary }, null, 2));
  // Raw titles/URLs only on request for a local match audit; delete the folder after use. Never set in CI.
  if (process.env.PROBE_RAW === '1') {
    mkdirSync('out-raw', { recursive: true });
    writeFileSync(`out-raw/probe-${date}-raw.json`, JSON.stringify({ date, rows }, null, 2));
  }

  const fmt = (n?: number) => (n === undefined || Number.isNaN(n) ? '—' : Math.round(n).toLocaleString('en-CA'));
  const md = [
    `# 数据探针结果 ${date}`,
    '',
    `来源：${[ebay && `eBay Browse（${EBAY_MARKETS.join(', ')}，含拍卖与一口价，均为挂牌价）`, rakuten && '乐天市场（挂牌价）', yahooAppId && 'Yahoo!ショッピング（二手挂牌价）'].filter(Boolean).join('；')}`,
    `汇率：ECB ${fx.date}（Source: ECB statistics）`,
    `门槛：≥${GATE_SHARE * 100}% 的 reference 有 ≥${GATE_MIN_EXACT} 条完全同款 → **${verdict}**（${passed}/${summary.length} = ${(share * 100).toFixed(0)}%）`,
    '',
    '| 品牌 | 家族 | Ref | 总挂牌 | 完全同款 | 其中 eBay/乐天/Yahoo | 近似 | 相似 | 排除 | P25 CAD | 中位 CAD | P75 CAD | 达标 |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    ...summary.map(s => `| ${s.brand} | ${s.family} | ${s.ref} | ${s.total} | ${s.exact}${s.exactDropped ? ` (-${s.exactDropped} 低价异常)` : ''} | ${s.exactEbay}/${s.exactRakuten}/${s.exactYahoo} | ${s.near} | ${s.similar} | ${s.excluded} | ${fmt(s.p25Cad)} | ${fmt(s.medianCad)} | ${fmt(s.p75Cad)} | ${s.passes ? '✅' : '❌'} |`),
    '',
    '说明：价格全部是挂牌价，不是成交价；区间只用完全同款；低于中位数 30% 的完全同款视为异常（多为零件或标错）并剔除。',
  ].join('\n');
  writeFileSync(`out/probe-${date}.md`, md);
  console.log(`\n${verdict}: ${passed}/${summary.length}. Wrote out/probe-${date}.{json,md}`);
}

main().catch(e => { console.error(e); process.exit(1); });
