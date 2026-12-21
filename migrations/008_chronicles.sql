-- 008 大事记（PRD 04）。007 已被 2026-12 天津航班占用，故顺延。
-- date 三档精度 YYYY / YYYY-MM / YYYY-MM-DD，不存伪日期。
CREATE TABLE IF NOT EXISTS chronicles (
  id            TEXT PRIMARY KEY,
  occurred_at   TEXT NOT NULL,
  occurred_to   TEXT,
  title         TEXT NOT NULL,
  body          TEXT NOT NULL DEFAULT '',
  category      TEXT NOT NULL DEFAULT 'life',
  importance    INTEGER NOT NULL DEFAULT 2,
  place         TEXT,
  source        TEXT,
  is_hidden     INTEGER NOT NULL DEFAULT 0,
  owner_id      INTEGER,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chronicles_date ON chronicles(occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_chronicles_category ON chronicles(category);

CREATE TABLE IF NOT EXISTS chronicle_links (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  chronicle_id TEXT NOT NULL,
  entity_type  TEXT NOT NULL CHECK (entity_type IN ('flight','rail','track')),
  entity_id    TEXT NOT NULL,
  note         TEXT DEFAULT '',
  created_at   TEXT NOT NULL,
  UNIQUE (chronicle_id, entity_type, entity_id)
);
CREATE INDEX IF NOT EXISTS idx_chronicle_links_chronicle ON chronicle_links(chronicle_id);
CREATE INDEX IF NOT EXISTS idx_chronicle_links_entity ON chronicle_links(entity_type, entity_id);
