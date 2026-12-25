/** Every Chinese character shown in the display face (var(--serif) in site/*.css). */
import { readFileSync } from 'node:fs';
import { TIER_ZH } from '../src/app/advice';

/** The report title is built on the server from these strings (brand names aside). */
function itemHeadlines(): string[] {
  const src = ['src/vision/identify.ts', 'src/vision/item.ts'].map(f => readFileSync(f, 'utf8')).join('\n');
  return [...src.matchAll(/headline\s*[:=](?!=)[^\n]*|const \w+_ZH\b[^=]*=\s*\{[\s\S]*?\};/g)].map(m => m[0]);
}

export function headingChars(): string {
  const html = ['site/index.html', 'site/app/index.html', 'site/404.html'].map(f => readFileSync(f, 'utf8')).join('\n');
  const headings = [...html.matchAll(/<(h[1-3])\b[^>]*>([\s\S]*?)<\/\1>/g)].map(m => m[2]!.replace(/<[^>]+>/g, ''));
  const text = [
    ...headings,
    ...Object.values(TIER_ZH), '填入报价后判断', // verdict labels
    '可以买先议价再等等别买',                    // quote calls (CALL_ZH in site/app/app.js)
    ...itemHeadlines(),
  ].join('');
  return [...new Set(text.match(/[\u2018-\u201D\u2026\u3000-\u30FF\u4E00-\u9FFF\uFF00-\uFFEF]/g) ?? [])].sort().join('');
}
