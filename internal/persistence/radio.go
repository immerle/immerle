package persistence

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/platform/db"
)

// RadioRepo persists internet radio stations.
type RadioRepo struct{ *base }

const radioCols = `id, name, stream_url, homepage_url, country, genres, languages, cover_art, cover_light, builtin, shared, sort_order, created_at, updated_at`

func scanStation(s rowScanner) (models.RadioStation, error) {
	var st models.RadioStation
	var builtin, light, shared int
	var genres, languages string
	var created, updated int64
	if err := s.Scan(&st.ID, &st.Name, &st.StreamURL, &st.HomepageURL, &st.Country, &genres, &languages, &st.CoverArt, &light, &builtin, &shared, &st.SortOrder, &created, &updated); err != nil {
		return st, err
	}
	st.Genres, st.Languages = splitCodes(genres), splitCodes(languages)
	st.Builtin, st.CoverLight, st.Shared = builtin != 0, light != 0, shared != 0
	st.CreatedAt = db.FromMillis(created)
	st.UpdatedAt = db.FromMillis(updated)
	return st, nil
}

// splitCodes reads a comma-separated column; the codes never hold a comma.
func splitCodes(s string) []string {
	if s == "" {
		return []string{}
	}
	return strings.Split(s, ",")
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
		stations[i].LikedAt, stations[i].Liked = liked[stations[i].ID]
	}
	return stations, nil
}

// ListKept returns the stations a user picked out of the catalogue, and the ones
// an admin added for everyone: the short list, for clients that cannot browse.
func (r *RadioRepo) ListKept(ctx context.Context, userID string) ([]models.RadioStation, error) {
	stations, err := r.ListForUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	kept := []models.RadioStation{}
	for _, st := range stations {
		if st.Liked || st.Shared || !st.Builtin {
			kept = append(kept, st)
		}
	}
	return kept, nil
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

// LikedIDs returns the ids of the stations the user has liked, and when.
func (r *RadioRepo) LikedIDs(ctx context.Context, userID string) (map[string]time.Time, error) {
	rows, err := r.bquery(ctx, r.mel.New("annotations").Select("item_id, starred_at").
		Where("user_id", "=", userID).Where("item_type", "=", "radio").WhereNotNull("starred_at"))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]time.Time{}
	for rows.Next() {
		var id string
		var at int64
		if err := rows.Scan(&id, &at); err != nil {
			return nil, err
		}
		out[id] = db.FromMillis(at)
	}
	return out, rows.Err()
}

// SaveBuiltin adds a station of the published catalogue, or refreshes it.
func (r *RadioRepo) SaveBuiltin(ctx context.Context, st models.RadioStation) error {
	now := db.Millis(time.Now())
	_, err := r.bexec(ctx, r.mel.NewInsert("radio_stations").
		Set("id", st.ID).Set("builtin", 1).Set("sort_order", 0).Set("created_at", now).
		Set("name", st.Name).UpdateDuplicateKey().
		Set("stream_url", st.StreamURL).UpdateDuplicateKey().
		Set("homepage_url", st.HomepageURL).UpdateDuplicateKey().
		Set("country", st.Country).UpdateDuplicateKey().
		Set("genres", strings.Join(st.Genres, ",")).UpdateDuplicateKey().
		Set("languages", strings.Join(st.Languages, ",")).UpdateDuplicateKey().
		Set("cover_art", st.CoverArt).UpdateDuplicateKey().
		Set("cover_light", db.Bool(st.CoverLight)).UpdateDuplicateKey().
		Set("updated_at", now).UpdateDuplicateKey().
		OnConflict("id"))
	return err
}

// SetShared adds stations of the catalogue for everyone, or takes them back.
func (r *RadioRepo) SetShared(ctx context.Context, ids []string, shared bool) error {
	if len(ids) == 0 {
		return nil
	}
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	_, err := r.bexec(ctx, r.mel.NewUpdate("radio_stations").Set("shared", db.Bool(shared)).
		Where("builtin", "=", 1).Where("id", "IN", args...))
	return err
}

// PruneBuiltins removes the built-in stations that nobody likes or shares.
func (r *RadioRepo) PruneBuiltins(ctx context.Context) error {
	_, err := r.exec(ctx, `DELETE FROM radio_stations WHERE builtin = 1 AND shared = 0 AND NOT EXISTS
		(SELECT 1 FROM annotations a WHERE a.item_type = 'radio' AND a.item_id = radio_stations.id AND a.starred_at IS NOT NULL)`)
	return err
}

// NewStationID returns a fresh id for a custom (non-builtin) station.
func NewStationID() string { return uuid.NewString() }
