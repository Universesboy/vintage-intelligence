import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { headingChars } from '../scripts/heading-chars';

describe('display font subset', () => {
  it('covers every heading character (else re-run scripts/subset-fonts.ts)', () => {
    const have = new Set(readFileSync('site/fonts/vi-display-zh.txt', 'utf8'));
    expect([...headingChars()].filter(c => !have.has(c))).toEqual([]);
  });
  it('stays under 150 KB', () => {
    expect(statSync('site/fonts/vi-display-zh.woff2').size).toBeLessThan(150 * 1024);
  });
});
