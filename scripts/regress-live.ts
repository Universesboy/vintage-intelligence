/**
 * Live regression: send Colin's own photos (tests/fixtures/img8427, cropped from his 2026-12-11
 * screenshot) to a deployed /v1/identify and check the brand is not reported as the movement maker.
 * Usage: npx tsx scripts/regress-live.ts https://vintage-intelligence-site.aicoachos.workers.dev
 */
import { readFileSync } from 'node:fs';
const base = process.argv[2] ?? 'https://vintage-intelligence-site.aicoachos.workers.dev';
const dir = new URL('../tests/fixtures/img8427/', import.meta.url);
const sets: Record<string, string[]> = { 'dial only': ['dial.jpg'], 'dial + caseback': ['dial.jpg', 'caseback.jpg'], 'all three': ['dial.jpg', 'lugs.jpg', 'caseback.jpg'] };
let bad = 0;
for (const [name, files] of Object.entries(sets)) {
  const photos = files.map(f => ({ dataUrl: 'data:image/jpeg;base64,' + readFileSync(new URL(f, dir)).toString('base64') }));
  const t0 = Date.now();
  const r = await fetch(`${base}/v1/identify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ photos }) });
  const j = (await r.json()) as { result?: { headline: string; brand: string | null; confidence: string; movement: unknown }; meta?: { usd: number | null }; error?: string };
  const fail = !r.ok || j.result?.brand === 'Seiko' || (j.result?.brand !== 'Vivienne Westwood' && j.result?.confidence === 'high');
  if (fail) bad++;
  console.log(`${fail ? 'FAIL' : 'ok  '} ${name.padEnd(16)} ${r.status} ${((Date.now() - t0) / 1000).toFixed(1)}s  ${j.result ? `${j.result.confidence} · ${j.result.headline}` : j.error}  usd=${j.meta?.usd ?? '?'}`);
}
process.exit(bad ? 1 : 0);
