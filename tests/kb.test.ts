import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import seed from '../kb/seed/kb-seed-v1.json';
import { decodeRolexSerial, type SerialRow } from '../src/kb/serial';

const rows = seed.serial_map as SerialRow[];

describe('migrations + seed', () => {
  it('all three D1 schemas apply on SQLite and every seeded fact has a citation', () => {
    for (const dbName of ['kb', 'market', 'app']) {
      const db = new DatabaseSync(':memory:');
      for (const f of readdirSync(`migrations/${dbName}`).sort()) db.exec(readFileSync(`migrations/${dbName}/${f}`, 'utf8'));
      db.close();
    }
    const db = new DatabaseSync(':memory:');
    db.exec(readFileSync('migrations/kb/0001_init.sql', 'utf8'));
    const ins = (table: string, o: Record<string, unknown>) => {
      const cols = Object.keys(o);
      db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`)
        .run(...cols.map(c => o[c] as string | number | null));
    };
    seed.sources.forEach(s => ins('source', s));
    seed.brands.forEach(b => ins('brand', b));
    seed.families.forEach(f => ins('family', f));
    seed.references.forEach(r => ins('reference', r));
    seed.serial_map.forEach(r => ins('serial_map', r));
    seed.citations.forEach(c => ins('kb_citation', c));

    const uncitedRefs = db.prepare(`SELECT id FROM reference WHERE id NOT IN (SELECT row_id FROM kb_citation WHERE row_table='reference')`).all();
    const uncitedSerials = db.prepare(`SELECT id FROM serial_map WHERE id NOT IN (SELECT row_id FROM kb_citation WHERE row_table='serial_map')`).all();
    expect(uncitedRefs).toEqual([]);
    expect(uncitedSerials).toEqual([]);

    const withSource = db.prepare(`SELECT r.ref_no, r.year_from, r.year_to, s.url, c.quote FROM reference r
      JOIN kb_citation c ON c.row_table='reference' AND c.row_id=r.id AND c.field='years'
      JOIN source s ON s.id=c.source_id WHERE r.ref_no='5513'`).get() as { url: string; year_to: number };
    expect(withSource.url).toContain('bobswatches.com');
    expect(withSource.year_to).toBe(1990);
    db.close();
  });
});

describe('decodeRolexSerial', () => {
  it('numeric serial in the 1970s: both sources agree within a year', () => {
    const d = decodeRolexSerial('3,600,000', rows);
    expect(d.yearFrom).toBeGreaterThanOrEqual(1973);
    expect(d.yearTo).toBeLessThanOrEqual(1974);
    expect(d.perSource).toHaveLength(2);
  });
  it('sources disagree -> range spans both answers', () => {
    // 7,500,000: Bernard -> 1982 (7,129,351 <= n < 7,862,000); Bob's -> 1983 (7,400,000 <= n < 8,070,022)
    const d = decodeRolexSerial('7500000', rows);
    expect(d.yearFrom).toBe(1982);
    expect(d.yearTo).toBe(1983);
    expect(d.notes.join()).toContain('并集');
  });
  it('serial reset: 750,000 fits both early 1950s and early 1960s', () => {
    const d = decodeRolexSerial('750000', rows);
    expect(d.yearFrom).toBeLessThanOrEqual(1953);
    expect(d.yearTo).toBeGreaterThanOrEqual(1961);
  });
  it('flags a source whose starts go backwards (Bob\'s lists 1978 below 1977)', () => {
    const d = decodeRolexSerial('5100000', rows);
    expect(d.notes.join()).toContain('src-bobs-serials 年份起始号不单调');
  });
  it('letter prefix', () => {
    const d = decodeRolexSerial('U123456', rows);
    expect(d.yearFrom).toBe(1997);
    expect(d.yearTo).toBe(1997);
  });
  it('unknown letter returns null range', () => {
    expect(decodeRolexSerial('Q123456', rows).yearFrom).toBeNull();
  });
});
