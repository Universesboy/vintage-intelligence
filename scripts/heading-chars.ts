/** Every Chinese character shown in the display face (var(--display) in site/*.css). */
import { readFileSync } from 'node:fs';
import { TIER_ZH } from '../src/app/advice';

export function headingChars(): string {
  const html = ['site/index.html', 'site/app/index.html', 'site/404.html'].map(f => readFileSync(f, 'utf8')).join('\n');
  const headings = [...html.matchAll(/<(h[1-3])\b[^>]*>([\s\S]*?)<\/\1>/g)].map(m => m[2]!.replace(/<[^>]+>/g, ''));
  const text = [
    ...headings,
    ...Object.values(TIER_ZH), '填入报价后判断', // verdict labels
    '可以买先议价再等等别买',                    // quote calls (CALL_ZH in site/app/app.js)
    '偏低常见偏高',                              // meter zones (site/meter.js)
    '拍照或选照片',                              // shutter button
  ].join('');
  return [...new Set(text.match(/[\u2018-\u201D\u2026\u3000-\u30FF\u4E00-\u9FFF\uFF00-\uFFEF]/g) ?? [])].sort().join('');
}
