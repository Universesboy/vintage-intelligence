/**
 * Vision model benchmark for reference identification (phase1 doc §5 / phase0 §5).
 *
 * Dataset dir:  <dir>/labels.csv  +  image files
 *   labels.csv columns: file,brand,ref,year_from,year_to,engraving
 *   (engraving = text visibly engraved/printed in the photo that a model should read, e.g. "5513" or "6105-8110"; may be empty)
 * Only real, labelled photos. No synthetic images, no made-up labels.
 *
 * Providers (env):
 *   BENCH_PROVIDER=workers-ai  CF_ACCOUNT_ID, CF_API_TOKEN, BENCH_MODEL (default @cf/meta/llama-4-scout-17b-16e-instruct)
 *   BENCH_PROVIDER=anthropic   ANTHROPIC_API_KEY, BENCH_MODEL (default claude-sonnet-5-5)
 *   BENCH_PRICE_IN / BENCH_PRICE_OUT  USD per million tokens (cost is reported as unknown if unset)
 *   BENCH_DRY_RUN=1  validate the dataset and print the plan without calling any API
 *
 * Usage: npx tsx scripts/bench-vision.ts <dataset-dir>
 * Output: out/bench-<provider>-<date>.json and .md
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseLabels, scoreRun, type Label, type Prediction } from '../src/bench/score';

const PROMPT = `You are identifying a vintage wristwatch from a photo.
Return ONLY JSON: {"brand": string|null, "candidates": [{"ref": string, "reason": string}] (up to 3, best first),
"era": {"from": number, "to": number} | null, "engravings_read": string[]}
- "engravings_read": exact text you can read on the dial, case back, between lugs or movement. Empty if none.
- If you cannot tell, use null / empty arrays. Do not guess a reference you cannot support with something visible.`;

const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

async function callWorkersAi(model: string, b64: string, mime: string) {
  const { CF_ACCOUNT_ID, CF_API_TOKEN } = process.env;
  if (!CF_ACCOUNT_ID || !CF_API_TOKEN) throw new Error('Set CF_ACCOUNT_ID and CF_API_TOKEN');
  // OpenAI-compatible endpoint (https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/).
  // Image as data-URI content part: confirm on the first real run; adjust here if the model rejects it.
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/ai/v1/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${CF_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      max_tokens: 600,
      messages: [{ role: 'user', content: [
        { type: 'text', text: PROMPT },
        { type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } },
      ] }],
    }),
  });
  if (!res.ok) throw new Error(`Workers AI ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const j = (await res.json()) as { choices: Array<{ message: { content: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  return { text: j.choices[0]?.message.content ?? '', tokensIn: j.usage?.prompt_tokens ?? null, tokensOut: j.usage?.completion_tokens ?? null };
}

async function callAnthropic(model: string, b64: string, mime: string) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error('Set ANTHROPIC_API_KEY');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model, max_tokens: 600,
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: mime, data: b64 } },
        { type: 'text', text: PROMPT },
      ] }],
    }),
  });
  if (!res.ok) throw new Error(`Anthropic ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const j = (await res.json()) as { content: Array<{ type: string; text?: string }>; usage?: { input_tokens?: number; output_tokens?: number } };
  return { text: j.content.find(c => c.type === 'text')?.text ?? '', tokensIn: j.usage?.input_tokens ?? null, tokensOut: j.usage?.output_tokens ?? null };
}

function parseModelJson(text: string): Omit<Prediction, 'file' | 'latencyMs' | 'tokensIn' | 'tokensOut' | 'error'> {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return { brand: null, candidates: [], era: null, engravingsRead: [] };
  try {
    const j = JSON.parse(m[0]) as { brand?: string | null; candidates?: Array<{ ref: string }>; era?: { from: number; to: number } | null; engravings_read?: string[] };
    return { brand: j.brand ?? null, candidates: (j.candidates ?? []).map(c => c.ref).slice(0, 3), era: j.era ?? null, engravingsRead: j.engravings_read ?? [] };
  } catch {
    return { brand: null, candidates: [], era: null, engravingsRead: [] };
  }
}

async function main() {
  const dir = process.argv[2];
  if (!dir || !existsSync(join(dir, 'labels.csv'))) {
    console.error('Usage: npx tsx scripts/bench-vision.ts <dataset-dir>  (needs <dir>/labels.csv; see header comment)');
    process.exit(2);
  }
  const labels: Label[] = parseLabels(readFileSync(join(dir, 'labels.csv'), 'utf8'));
  if (labels.length === 0) throw new Error('labels.csv has no rows: add real labelled photos first');
  const missing = labels.filter(l => !existsSync(join(dir, l.file)));
  if (missing.length) throw new Error(`Missing image files: ${missing.map(m => m.file).join(', ')}`);
  const provider = process.env.BENCH_PROVIDER ?? 'workers-ai';
  const model = process.env.BENCH_MODEL ?? (provider === 'anthropic' ? 'claude-sonnet-5-5' : '@cf/meta/llama-4-scout-17b-16e-instruct');
  console.log(`${labels.length} labelled photos; provider=${provider}; model=${model}`);
  if (process.env.BENCH_DRY_RUN) {
    console.log('Dry run: dataset OK, no API calls made.');
    return;
  }

  const preds: Prediction[] = [];
  for (const l of labels) {
    const mime = MIME[extname(l.file).toLowerCase()];
    if (!mime) throw new Error(`Unsupported image type: ${l.file}`);
    const b64 = readFileSync(join(dir, l.file)).toString('base64');
    const t0 = Date.now();
    try {
      const r = provider === 'anthropic' ? await callAnthropic(model, b64, mime) : await callWorkersAi(model, b64, mime);
      preds.push({ file: l.file, ...parseModelJson(r.text), latencyMs: Date.now() - t0, tokensIn: r.tokensIn, tokensOut: r.tokensOut, error: null });
    } catch (e) {
      preds.push({ file: l.file, brand: null, candidates: [], era: null, engravingsRead: [], latencyMs: Date.now() - t0, tokensIn: null, tokensOut: null, error: String(e) });
    }
    console.log(`${l.file}: ${preds.at(-1)!.candidates.join(' | ') || preds.at(-1)!.error}`);
  }

  const priceIn = process.env.BENCH_PRICE_IN ? Number(process.env.BENCH_PRICE_IN) : null;
  const priceOut = process.env.BENCH_PRICE_OUT ? Number(process.env.BENCH_PRICE_OUT) : null;
  const s = scoreRun(labels, preds, priceIn, priceOut);
  const date = new Date().toISOString().slice(0, 10);
  mkdirSync('out', { recursive: true });
  const base = `out/bench-${provider}-${date}`;
  writeFileSync(`${base}.json`, JSON.stringify({ provider, model, date, summary: s, preds }, null, 2));
  writeFileSync(`${base}.md`, [
    `# 视觉模型评测 ${provider} / ${model}（${date}）`,
    `样本 ${s.n} 张（失败 ${s.errors}）`,
    `- 品牌正确率：${(s.brandAcc * 100).toFixed(0)}%`,
    `- Reference top-1：${(s.top1 * 100).toFixed(0)}%；top-3：${(s.top3 * 100).toFixed(0)}%`,
    `- 年代区间与标注重叠：${(s.eraOverlap * 100).toFixed(0)}%`,
    `- 刻印读出率（仅统计有刻印标注的样本，n=${s.engravingN}）：${(s.engravingRead * 100).toFixed(0)}%`,
    `- 延迟 P50 ${s.p50Ms} ms，P95 ${s.p95Ms} ms`,
    `- 单张成本：${s.costPerImageUsd === null ? '未知（未设置单价）' : `$${s.costPerImageUsd.toFixed(5)}`}`,
  ].join('\n'));
  console.log(`Wrote ${base}.{json,md}`);
}

main().catch(e => { console.error(e); process.exit(1); });
