CREATE TABLE rooms (
  code TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  rev INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
CREATE INDEX rooms_updated ON rooms(updated);

