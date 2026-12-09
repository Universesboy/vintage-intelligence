-- Knowledge base (D1 "kb"). Every fact row must have at least one kb_citation row.
CREATE TABLE brand (id TEXT PRIMARY KEY, name TEXT NOT NULL, country TEXT);
CREATE TABLE family (id TEXT PRIMARY KEY, brand_id TEXT NOT NULL REFERENCES brand(id), name TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('A','B','C')));
CREATE TABLE reference (id TEXT PRIMARY KEY, family_id TEXT NOT NULL REFERENCES family(id), ref_no TEXT NOT NULL,
  year_from INT, year_to INT, caliber TEXT, case_mm REAL, material TEXT, origin_country TEXT, notes TEXT);
CREATE TABLE feature (id TEXT PRIMARY KEY, reference_id TEXT NOT NULL REFERENCES reference(id), part TEXT NOT NULL,
  variant TEXT, year_from INT, year_to INT, description TEXT);
-- One row per (source, year): conflicting sources are kept side by side, never merged.
CREATE TABLE serial_map (id TEXT PRIMARY KEY, brand_id TEXT NOT NULL REFERENCES brand(id), kind TEXT NOT NULL,
  serial_start TEXT NOT NULL, year INT NOT NULL, source_id TEXT NOT NULL, approx INT NOT NULL DEFAULT 0);
CREATE TABLE risk_rule (id TEXT PRIMARY KEY, family_id TEXT REFERENCES family(id), part TEXT, rule TEXT, severity TEXT);
CREATE TABLE source (id TEXT PRIMARY KEY, title TEXT, url TEXT NOT NULL, publisher TEXT,
  kind TEXT CHECK (kind IN ('official','auction','dealer','publication','collector')), accessed_at TEXT NOT NULL);
CREATE TABLE kb_citation (row_table TEXT NOT NULL, row_id TEXT NOT NULL, source_id TEXT NOT NULL REFERENCES source(id),
  field TEXT, quote TEXT NOT NULL, PRIMARY KEY (row_table, row_id, source_id, field));
CREATE INDEX idx_ref_no ON reference(ref_no);
CREATE INDEX idx_serial ON serial_map(brand_id, kind, year);
