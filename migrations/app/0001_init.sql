-- App data (D1 "app"): dossiers, photos, matches, user outcomes, cost/quality log.
CREATE TABLE user (id TEXT PRIMARY KEY, email TEXT UNIQUE, created_at TEXT NOT NULL, home_country TEXT DEFAULT 'CA', province TEXT);
CREATE TABLE dossier (id TEXT PRIMARY KEY, user_id TEXT REFERENCES user(id), category TEXT NOT NULL, status TEXT NOT NULL,
  version INT NOT NULL DEFAULT 1, data_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE photo (id TEXT PRIMARY KEY, dossier_id TEXT NOT NULL REFERENCES dossier(id), r2_key TEXT NOT NULL, part TEXT,
  width INT, height INT, created_at TEXT NOT NULL);
CREATE TABLE match (dossier_id TEXT NOT NULL REFERENCES dossier(id), obs_id TEXT NOT NULL, level TEXT NOT NULL,
  diff_json TEXT, decided_by TEXT NOT NULL, PRIMARY KEY (dossier_id, obs_id));
CREATE TABLE outcome (dossier_id TEXT PRIMARY KEY REFERENCES dossier(id), bought INT, paid_amount REAL, paid_currency TEXT,
  later_auth TEXT, consent_share INT NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE run_log (id TEXT PRIMARY KEY, dossier_id TEXT, module TEXT NOT NULL, model TEXT, tokens_in INT, tokens_out INT,
  cost_usd REAL, latency_ms INT, ok INT NOT NULL, error TEXT, at TEXT NOT NULL);
