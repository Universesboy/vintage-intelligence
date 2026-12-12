/**
 * Live regression: send Colin's own photos (tests/fixtures/img8427, cropped from his 2026-12-11
 * screenshot) to a deployed /v1/identify and check the brand is not reported as the movement maker.
 * Usage: npx tsx scripts/regress-live.ts https://vintage-intelligence-site.aicoachos.workers.dev
 */
import { readFileSync } from 'node:fs';
const base = process.argv[2] ?? 'https://vintage-intelligence-site.aicoachos.workers.dev';
// Full-size originals (img8424) and the low-res crops from the bug screenshot (img8427).
const dir = new URL('../tests/fixtures/', import.meta.url);
const sets: Record<string, string[]> = {
  'orig dial': ['img8424/dial.jpg'], 'orig dial+back': ['img8424/dial.jpg', 'img8424/caseback.jpg'], 'orig all three': ['img8424/dial.jpg', 'img8424/back-bracelet.jpg', 'img8424/caseback.jpg'],
  'crop dial': ['img8427/dial.jpg'], 'crop dial+back': ['img8427/dial.jpg', 'img8427/caseback.jpg'],
};
let bad = 0;
for (const [name, files] of Object.entries(sets)) {
  const photos = files.map(f => ({ dataUrl: 'data:image/jpeg;base64,' + readFileSync(new URL(f, dir)).toString('base64') }));
  const t0 = Date.now();
  const r = await fetch(`${base}/v1/identify${process.env.MODEL ? '?model=' + encodeURIComponent(process.env.MODEL) : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ photos }) });
  const j = (await r.json()) as { result?: { headline: string; brand: string | null; confidence: string; movement: unknown }; meta?: { usd: number | null }; error?: string };
  const b = j.result?.brand ?? null;
  // Unknown brand is acceptable (asks for a retake); a wrong brand is a failure.
  // A brand shown as a firm answer must be right; '可能是 X，还不确定' is allowed.
  const fail = !r.ok || (b !== null && b !== 'Vivienne Westwood' && !/还不确定/.test(j.result?.headline ?? ''));
  if (fail) bad++;
  console.log(`${fail ? 'FAIL' : 'ok  '} ${name.padEnd(15)} ${r.status} ${((Date.now() - t0) / 1000).toFixed(1)}s  ${j.result ? `${j.result.confidence} · ${j.result.headline}` : j.error}  usd=${j.meta?.usd ?? '?'}`);
}
process.exit(bad ? 1 : 0);
