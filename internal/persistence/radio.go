package persistence

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/google/uuid"

	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/platform/db"
)

// RadioRepo persists internet radio stations.
type RadioRepo struct{ *base }

const radioCols = `id, name, stream_url, homepage_url, country, cover_art, builtin, sort_order, created_at, updated_at`

func scanStation(s rowScanner) (models.RadioStation, error) {
	var st models.RadioStation
	var builtin int
	var created, updated int64
	if err := s.Scan(&st.ID, &st.Name, &st.StreamURL, &st.HomepageURL, &st.Country, &st.CoverArt, &builtin, &st.SortOrder, &created, &updated); err != nil {
		return st, err
	}
	st.Builtin = builtin != 0
	st.CreatedAt = db.FromMillis(created)
	st.UpdatedAt = db.FromMillis(updated)
	return st, nil
}

// List returns all stations ordered by sort_order then name.
func (r *RadioRepo) List(ctx context.Context) ([]models.RadioStation, error) {
	rows, err := r.bquery(ctx, r.mel.New("radio_stations").Select(radioCols).
		OrderBy("sort_order", "").OrderBy("name", ""))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []models.RadioStation{}
	for rows.Next() {
		st, err := scanStation(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, st)
	}
	return out, rows.Err()
}

// ListForUser returns all stations with each station's Liked flag set for userID.
func (r *RadioRepo) ListForUser(ctx context.Context, userID string) ([]models.RadioStation, error) {
	stations, err := r.List(ctx)
	if err != nil {
		return nil, err
	}
	liked, err := r.LikedIDs(ctx, userID)
	if err != nil {
		return nil, err
	}
	for i := range stations {
		stations[i].Liked = liked[stations[i].ID]
	}
	return stations, nil
}

// Get returns a station by id, or ErrNotFound.
func (r *RadioRepo) Get(ctx context.Context, id string) (models.RadioStation, error) {
	st, err := scanStation(r.bqueryRow(ctx, r.mel.New("radio_stations").Select(radioCols).Where("id", "=", id)))
	if errors.Is(err, sql.ErrNoRows) {
		return st, ErrNotFound
	}
	return st, err
}

// Create inserts a station.
func (r *RadioRepo) Create(ctx context.Context, st models.RadioStation) error {
	_, err := r.bexec(ctx, r.mel.NewInsert("radio_stations").
		Set("id", st.ID).Set("name", st.Name).Set("stream_url", st.StreamURL).Set("homepage_url", st.HomepageURL).
		Set("country", st.Country).Set("cover_art", st.CoverArt).Set("builtin", db.Bool(st.Builtin)).
		Set("sort_order", st.SortOrder).Set("created_at", db.Millis(st.CreatedAt)).Set("updated_at", db.Millis(st.UpdatedAt)))
	return err
}

// Update changes a station's name, stream, homepage and cover.
func (r *RadioRepo) Update(ctx context.Context, st models.RadioStation) error {
	_, err := r.bexec(ctx, r.mel.NewUpdate("radio_stations").
		Set("name", st.Name).Set("stream_url", st.StreamURL).Set("homepage_url", st.HomepageURL).
		Set("cover_art", st.CoverArt).Set("updated_at", db.Millis(st.UpdatedAt)).Where("id", "=", st.ID))
	return err
}

// Delete removes a station (callers must refuse built-ins).
func (r *RadioRepo) Delete(ctx context.Context, id string) error {
	_, err := r.bexec(ctx, r.mel.NewDelete("radio_stations").Where("id", "=", id).Where("builtin", "=", 0))
	return err
}

// SetLiked marks (or clears) a station as a favorite for the user. Likes are
// stored as a 'radio' annotation, a separate item_type from track stars — so
// liked radios never surface in the (track-based) "liked songs" view.
func (r *RadioRepo) SetLiked(ctx context.Context, userID, stationID string, liked bool) error {
	if liked {
		_, err := r.bexec(ctx, r.mel.NewInsert("annotations").
			Set("user_id", userID).Set("item_type", "radio").Set("item_id", stationID).
			Set("starred_at", db.Millis(time.Now())).UpdateDuplicateKey().
			OnConflict("user_id", "item_type", "item_id"))
		return err
	}
	_, err := r.bexec(ctx, r.mel.NewUpdate("annotations").Set("starred_at", nil).
		Where("user_id", "=", userID).Where("item_type", "=", "radio").Where("item_id", "=", stationID))
	return err
}

// LikedIDs returns the set of station ids the user has liked.
func (r *RadioRepo) LikedIDs(ctx context.Context, userID string) (map[string]bool, error) {
	rows, err := r.bquery(ctx, r.mel.New("annotations").Select("item_id").
		Where("user_id", "=", userID).Where("item_type", "=", "radio").WhereNotNull("starred_at"))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out[id] = true
	}
	return out, rows.Err()
}

// SyncBuiltins makes the built-in stations match the published list: known ones
// are refreshed, new ones are inserted. With prune, built-ins that are no longer
// listed are removed; likes are kept, in case they come back. Custom stations
// are never touched, nor are covers (see SetBuiltinCover). It is all or nothing.
func (r *RadioRepo) SyncBuiltins(ctx context.Context, stations []models.RadioStation, prune bool) error {
	return r.withTx(ctx, func(tx *sql.Tx) error {
		exec := func(sb sqlBuilder) (int64, error) {
			q, args, err := sb.Get()
			if err != nil {
				return 0, err
			}
			res, err := tx.ExecContext(ctx, r.rebind(q), args...)
			if err != nil {
				return 0, err
			}
			return res.RowsAffected()
		}
		now := db.Millis(time.Now())
		ids := make([]any, 0, len(stations))
		for i, s := range stations {
			ids = append(ids, s.ID)
			updated, err := exec(r.mel.NewUpdate("radio_stations").
				Set("name", s.Name).Set("stream_url", s.StreamURL).Set("homepage_url", s.HomepageURL).
				Set("country", s.Country).Set("sort_order", i).Set("updated_at", now).
				Where("id", "=", s.ID).Where("builtin", "=", 1))
			if err != nil {
				return err
			}
			if updated > 0 {
				continue
			}
			if _, err := exec(r.mel.NewInsert("radio_stations").
				Set("id", s.ID).Set("name", s.Name).Set("stream_url", s.StreamURL).Set("homepage_url", s.HomepageURL).
				Set("country", s.Country).Set("cover_art", "").Set("builtin", 1).
				Set("sort_order", i).Set("created_at", now).Set("updated_at", now)); err != nil {
				return err
			}
		}
		if !prune || len(ids) == 0 {
			return nil
		}
		_, err := exec(r.mel.NewDelete("radio_stations").Where("builtin", "=", 1).Where("id", "NOT IN", ids...))
		return err
	})
}

// SetBuiltinCover records the logo of a built-in station.
func (r *RadioRepo) SetBuiltinCover(ctx context.Context, id, coverArt string) error {
	_, err := r.bexec(ctx, r.mel.NewUpdate("radio_stations").
		Set("cover_art", coverArt).Where("id", "=", id).Where("builtin", "=", 1))
	return err
}

// NewStationID returns a fresh id for a custom (non-builtin) station.
func NewStationID() string { return uuid.NewString() }
