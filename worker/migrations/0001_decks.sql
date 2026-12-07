CREATE TABLE IF NOT EXISTS decks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  presenter TEXT DEFAULT '',
  slides INTEGER DEFAULT 0,
  status TEXT DEFAULT 'draft',
  size INTEGER DEFAULT 0,
  chunks INTEGER DEFAULT 0,
  edit_hash TEXT NOT NULL,
  is_default INTEGER DEFAULT 0,
  archived INTEGER DEFAULT 0,
  seed INTEGER DEFAULT 0,
  created_at TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS deck_chunks (
  deck_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (deck_id, seq)
);
