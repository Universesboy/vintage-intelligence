# Front-end design notes (December 2026)

Concept: an auction catalogue. Large photographs on white, serif headings, hairlines, one deep green. Retro comes from the objects and the typesetting, modern from white space, tech from live data shown as it is. No imitation instruments: Colin rejected the needle meter, the hardware look and four earlier palettes (petrol with amber, graphite with champagne, silver, walnut).

- **Order of a report:** photo, name, verdict, asking-price range, then the record (evidence, risks, prices by country, what to verify). The verdict comes before the numbers because people read this standing in a shop.
- **Price axis (`site/price-axis.js`):** a linear CAD scale. Dots are listings the API returned (at most 6, the ones nearest the median; the caption says when some are left out). The band is P25–P75, the thin tick the median, the red line the seller. `tests/price-axis.test.ts` checks that the line falls on the same side of the band as `src/app/advice.ts`. With low confidence or a sourced mismatch no seller line is drawn; with fewer than 4 listings no range is drawn. The landed-cost quote shows no dots, because its API returns only the 8 cheapest listings.
- **Colour:** tokens in `site/styles.css`. Green is for the main button, links and data. Red marks the seller's price. Good, caution and bad verdicts differ in wording as well as colour.
- **Type:** Source Serif 4 and Noto Serif SC for headings, Hanken Grotesk and the system Chinese font for text (all OFL). The Chinese serif file holds only the characters used in headings and report titles. After changing one, run `npx tsx scripts/subset-fonts.ts <NotoSerifSC[wght].ttf>`; `tests/fonts.test.ts` fails if a character is missing.
- **Pictures:** public-domain objects from The Met, listed in `site/img/CREDITS.md`. They illustrate categories and are captioned as museum objects.
- **App states:** `body[data-state]` is `idle`, `scan` or `report` (set in `setState()` in `site/app/app.js`), and `app.css` lays out each one.
- **CSP:** no inline styles. Set styles from JavaScript through `element.style` only.
