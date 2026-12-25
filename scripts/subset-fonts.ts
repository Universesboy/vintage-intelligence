/**
 * Build site/fonts/vi-serif-zh.woff2: Noto Serif SC cut down to the Chinese characters that
 * headings actually use, at one weight. Run after changing any heading text:
 *   npx tsx scripts/subset-fonts.ts path/to/NotoSerifSC[wght].ttf
 * Source (OFL 1.1): https://github.com/google/fonts/tree/main/ofl/notoserifsc
 * tests/fonts.test.ts fails when a character is missing.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import subsetFont from 'subset-font';
import { headingChars } from './heading-chars';

const src = process.argv[2];
if (!src) throw new Error('Usage: npx tsx scripts/subset-fonts.ts <NotoSerifSC[wght].ttf>');
const chars = headingChars();
const out = await subsetFont(readFileSync(src), chars, { targetFormat: 'woff2', variationAxes: { wght: 560 } });
writeFileSync('site/fonts/vi-serif-zh.woff2', out);
writeFileSync('site/fonts/vi-serif-zh.txt', chars + '\n');
console.log(`${[...chars].length} characters, ${(out.length / 1024).toFixed(1)} KB`);
