-- Price observations (D1 "market"). Only 'asking' is available from current legal sources.
CREATE TABLE price_obs (id TEXT PRIMARY KEY, source TEXT NOT NULL, site_country TEXT, url TEXT NOT NULL, fetched_at TEXT NOT NULL,
  price_type TEXT NOT NULL CHECK (price_type IN ('asking','sold','auction','dealer_authenticated','user_reported')),
  amount REAL NOT NULL, currency TEXT NOT NULL, condition TEXT, has_box INT, has_papers INT,
  title TEXT, parsed_ref TEXT, family_id TEXT, raw_json TEXT,
  expires_at TEXT);  -- respect each source's caching terms
CREATE INDEX idx_obs_family ON price_obs(family_id, parsed_ref, price_type);
CREATE TABLE fx_rate (date TEXT NOT NULL, base TEXT NOT NULL, quote TEXT NOT NULL, rate REAL NOT NULL, source TEXT NOT NULL,
  PRIMARY KEY (date, base, quote, source));
