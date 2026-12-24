# Front-end design notes (December 2026)

Concept: a 1970s bench instrument rebuilt for a phone screen. Retro comes from real objects (petrol enamel, back-lit amber meter, vermilion shutter, till slip), modern from restraint, tech from real feedback (camera frame, scan beam, live seconds, a needle driven by live asking prices).

- **One showpiece:** the price meter (`site/meter.js`). Its three zones are below P25, P25–P75 and above P75, the same cut-offs as `src/app/advice.ts` (`tests/meter.test.ts` checks this). The needle stays parked when the server could not compare prices: low confidence, fewer than 4 listings, or a sourced mismatch.
- **Colour:** tokens in `site/styles.css`. Vermilion is for the main action and the "high" zone only; amber is for the meter and what needs attention.
- **Type:** Saira (OFL) for Latin and digits, Glow Sans SC Wide Heavy (OFL) for Chinese headings, system Chinese font for body text. The Chinese file holds only the characters used in headings. After changing a heading, run `npx tsx scripts/subset-fonts.ts <GlowSansSC-Wide-Heavy.otf>`; `tests/fonts.test.ts` fails if a character is missing.
- **App states:** `body[data-state]` is `idle`, `scan` or `report` (set in `setState()` in `site/app/app.js`), and `app.css` lays out each one.
- **CSP:** no inline styles. Set styles from JavaScript through `element.style` only.
