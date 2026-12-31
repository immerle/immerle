-- +goose Up
-- +goose StatementBegin
-- What the scanner last read from each audio file, so a scan skips the files
-- whose signature (size, mtime, lyrics sidecar, reader version) is unchanged.
-- Several identical files can share one track, hence a table of its own.
CREATE TABLE IF NOT EXISTS scanned_files (
    path      TEXT PRIMARY KEY,
    signature TEXT NOT NULL,
    track_id  TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_scanned_files_track ON scanned_files(track_id);
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TABLE IF EXISTS scanned_files;
-- +goose StatementEnd
