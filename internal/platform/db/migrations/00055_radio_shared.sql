-- +goose Up
-- +goose StatementBegin
ALTER TABLE radio_stations ADD COLUMN shared BIGINT NOT NULL DEFAULT 0;
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
ALTER TABLE radio_stations DROP COLUMN shared;
-- +goose StatementEnd
