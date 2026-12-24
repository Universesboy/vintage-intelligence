/**
 * Build site/fonts/vi-display-zh.woff2: Glow Sans SC Wide Heavy cut down to the Chinese characters
 * that headings actually use. Run after changing any heading text:
 *   npx tsx scripts/subset-fonts.ts path/to/GlowSansSC-Wide-Heavy.otf
 * Source (OFL 1.1): https://github.com/welai/glow-sans/releases (v0.93). tests/fonts.test.ts fails when a character is missing.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import subsetFont from 'subset-font';
import { headingChars } from './heading-chars';

const src = process.argv[2];
if (!src) throw new Error('Usage: npx tsx scripts/subset-fonts.ts <GlowSansSC-Wide-Heavy.otf>');
const chars = headingChars();
const out = await subsetFont(readFileSync(src), chars, { targetFormat: 'woff2' });
writeFileSync('site/fonts/vi-display-zh.woff2', out);
writeFileSync('site/fonts/vi-display-zh.txt', chars + '\n');
console.log(`${[...chars].length} characters, ${(out.length / 1024).toFixed(1)} KB`);
