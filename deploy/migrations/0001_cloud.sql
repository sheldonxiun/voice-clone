CREATE TABLE voices (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_key TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Claims deliberately do not expire: an interrupted Fish create may have succeeded.
CREATE TABLE create_claims (
  name_key TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  phase TEXT NOT NULL CHECK (phase IN ('reserved', 'creating')),
  created_at TEXT NOT NULL
);

CREATE TABLE refresh_control (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  owner TEXT,
  expires_at INTEGER NOT NULL DEFAULT 0,
  cursor TEXT
);

INSERT INTO refresh_control (id) VALUES (1);
