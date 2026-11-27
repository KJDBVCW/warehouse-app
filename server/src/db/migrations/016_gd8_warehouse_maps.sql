CREATE TABLE warehouse_map_images (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  checksum     TEXT NOT NULL,
  mime_type    TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg')),
  content      BLOB NOT NULL,
  UNIQUE (warehouse_id, checksum)
);

CREATE TABLE warehouse_map_versions (
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  version      INTEGER NOT NULL CHECK (version > 0),
  image_id     INTEGER NOT NULL REFERENCES warehouse_map_images(id),
  marks_json   TEXT NOT NULL,
  reason       TEXT NOT NULL,
  created_by   INTEGER NOT NULL REFERENCES users(id),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (warehouse_id, version)
);
