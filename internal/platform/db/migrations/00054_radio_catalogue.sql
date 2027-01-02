-- +goose Up
-- +goose StatementBegin
ALTER TABLE radio_stations ADD COLUMN genres TEXT NOT NULL DEFAULT '';
-- +goose StatementEnd
-- +goose StatementBegin
ALTER TABLE radio_stations ADD COLUMN languages TEXT NOT NULL DEFAULT '';
-- +goose StatementEnd
-- +goose StatementBegin
ALTER TABLE radio_stations ADD COLUMN cover_light INTEGER NOT NULL DEFAULT 0;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
ALTER TABLE radio_stations DROP COLUMN cover_light;
-- +goose StatementEnd
-- +goose StatementBegin
ALTER TABLE radio_stations DROP COLUMN languages;
-- +goose StatementEnd
-- +goose StatementBegin
ALTER TABLE radio_stations DROP COLUMN genres;
-- +goose StatementEnd
