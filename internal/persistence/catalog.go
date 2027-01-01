package persistence

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"golang.org/x/text/unicode/norm"

	"github.com/immerle/immerle/internal/lib/matching"
	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/platform/db"
)

// CatalogRepo persists artists, albums and tracks. It exposes idempotent upsert
// helpers used by the scanner and the on-demand catalog.
type CatalogRepo struct{ *base }

// ---- Artists ----

func scanArtist(s rowScanner) (models.Artist, error) {
	var a models.Artist
	var createdAt int64
	if err := s.Scan(&a.ID, &a.Name, &a.SortName, &a.MBID, &a.CoverArt, &createdAt); err != nil {
		return a, err
	}
	a.CreatedAt = db.FromMillis(createdAt)
	return a, nil
}

// UpsertArtist inserts the artist or returns the id of an existing one matched by
// MBID (preferred) or name. It is idempotent.
func (r *CatalogRepo) UpsertArtist(ctx context.Context, a models.Artist) (string, error) {
	if a.MBID != "" {
		var id string
		err := r.bqueryRow(ctx, r.mel.New("artists").Select("id").Where("mbid", "=", a.MBID)).Scan(&id)
		if err == nil {
			return id, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return "", err
		}
	}
	var id string
	err := r.bqueryRow(ctx, r.mel.New("artists").Select("id").Where("name", "=", a.Name)).Scan(&id)
	if err == nil {
		// Backfill MBID if we learned it.
		if a.MBID != "" {
			if _, err := r.bexec(ctx, r.mel.NewUpdate("artists").Set("mbid", a.MBID).
				Where("id", "=", id).Where("mbid", "=", "")); err != nil {
				return "", err
			}
		}
		return id, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	_, err = r.bexec(ctx, r.mel.NewInsert("artists").
		Set("id", a.ID).Set("name", a.Name).Set("sort_name", a.SortName).Set("mbid", a.MBID).
		Set("cover_art", a.CoverArt).Set("created_at", db.Millis(a.CreatedAt)))
	if err != nil {
		return "", err
	}
	return a.ID, nil
}

// GetArtist returns one artist with its album count.
func (r *CatalogRepo) GetArtist(ctx context.Context, id string) (models.Artist, error) {
	row := r.bqueryRow(ctx, r.mel.New("artists").
		Select("id", "name", "sort_name", "mbid", "cover_art", "created_at").Where("id", "=", id))
	a, err := scanArtist(row)
	if errors.Is(err, sql.ErrNoRows) {
		return a, ErrNotFound
	}
	if err != nil {
		return a, err
	}
	if err := r.bqueryRow(ctx, r.mel.New("albums").Select("COUNT(*)").Where("artist_id", "=", id)).Scan(&a.AlbumCount); err != nil {
		return a, err
	}
	return a, nil
}

// artistCoverColumn is an artist's cover art id, or their latest album's when
// they have no photo. An album without a cover id is served by its own id (see
// CoverService.resolveOriginal).
const artistCoverColumn = `COALESCE(NULLIF(a.cover_art, ''), (SELECT COALESCE(NULLIF(cal.cover_art, ''), cal.id)
	FROM albums cal WHERE cal.artist_id = a.id ORDER BY cal.year DESC, cal.id LIMIT 1), '')`

// ListArtists returns all artists with album counts ordered by name.
func (r *CatalogRepo) ListArtists(ctx context.Context) ([]models.Artist, error) {
	// album_count is a correlated subquery column; melody passes raw select
	// columns through verbatim, so the generated SQL is identical.
	rows, err := r.bquery(ctx, r.mel.New("artists a").Select(
		"a.id", "a.name", "a.sort_name", "a.mbid", artistCoverColumn+" AS cover_art", "a.created_at",
		"(SELECT COUNT(*) FROM albums al WHERE al.artist_id = a.id) AS album_count",
	).OrderBy("a.name", ""))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []models.Artist
	for rows.Next() {
		var a models.Artist
		var createdAt int64
		if err := rows.Scan(&a.ID, &a.Name, &a.SortName, &a.MBID, &a.CoverArt, &createdAt, &a.AlbumCount); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// ---- Albums ----

// albumSelect joins artists and computes song_count/duration via correlated
// subqueries — neither a JOIN nor a subquery column is expressible by melody, so
// every read built on it (GetAlbum, ListAlbumsByArtist, ListAlbums, Search)
// stays hand-written.
const albumSelect = `
	SELECT al.id, al.name, al.sort_name, al.artist_id, ar.name, al.mbid, al.year, al.genre,
	       COALESCE(NULLIF(al.cover_art,''),
	                (SELECT t.cover_art FROM tracks t
	                 WHERE t.album_id = al.id AND t.cover_art <> ''
	                 ORDER BY t.disc_no, t.track_no LIMIT 1), '') AS cover_art,
	       al.is_compilation, al.created_at,
	       (SELECT COUNT(*) FROM tracks t WHERE t.album_id = al.id) AS song_count,
	       (SELECT COALESCE(SUM(t.duration),0) FROM tracks t WHERE t.album_id = al.id) AS duration
	FROM albums al JOIN artists ar ON ar.id = al.artist_id`

func scanAlbum(s rowScanner) (models.Album, error) {
	var a models.Album
	var isComp int
	var createdAt int64
	if err := s.Scan(&a.ID, &a.Name, &a.SortName, &a.ArtistID, &a.ArtistName, &a.MBID, &a.Year, &a.Genre, &a.CoverArt, &isComp, &createdAt, &a.SongCount, &a.Duration); err != nil {
		return a, err
	}
	a.IsCompilation = isComp != 0
	a.CreatedAt = db.FromMillis(createdAt)
	return a, nil
}

// UpsertAlbum inserts or finds an album by (MBID) or (artist_id, name).
func (r *CatalogRepo) UpsertAlbum(ctx context.Context, a models.Album) (string, error) {
	if a.MBID != "" {
		var id string
		err := r.bqueryRow(ctx, r.mel.New("albums").Select("id").Where("mbid", "=", a.MBID)).Scan(&id)
		if err == nil {
			return id, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return "", err
		}
	}
	var id string
	err := r.bqueryRow(ctx, r.mel.New("albums").Select("id").
		Where("artist_id", "=", a.ArtistID).Where("name", "=", a.Name)).Scan(&id)
	if err == nil {
		// Conditional merge: keep the stored value unless the incoming one is
		// non-zero/non-empty (year, genre, mbid, cover) — only is_compilation is
		// overwritten outright.
		if _, err := r.bexec(ctx, r.mel.NewUpdate("albums").
			SetRaw("year", "COALESCE(NULLIF(?,0), year)", a.Year).
			SetRaw("sort_name", "COALESCE(NULLIF(?,''), sort_name)", a.SortName).
			SetRaw("genre", "COALESCE(NULLIF(?,''), genre)", a.Genre).
			SetRaw("cover_art", "CASE WHEN cover_art='' THEN ? ELSE cover_art END", a.CoverArt).
			Set("is_compilation", db.Bool(a.IsCompilation)).
			SetRaw("mbid", "CASE WHEN mbid='' THEN ? ELSE mbid END", a.MBID).
			Where("id", "=", id)); err != nil {
			return "", err
		}
		return id, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	_, err = r.bexec(ctx, r.mel.NewInsert("albums").
		Set("id", a.ID).Set("name", a.Name).Set("sort_name", a.SortName).Set("artist_id", a.ArtistID).Set("mbid", a.MBID).Set("year", a.Year).
		Set("genre", a.Genre).Set("cover_art", a.CoverArt).Set("is_compilation", db.Bool(a.IsCompilation)).
		Set("created_at", db.Millis(a.CreatedAt)))
	if err != nil {
		return "", err
	}
	return a.ID, nil
}

// TrackLinks names the artist and album a track belongs to, as read from its
// tags (or typed in the admin editor).
type TrackLinks struct {
	Artist, ArtistSort           string
	AlbumArtist, AlbumArtistSort string
	MBArtistID                   string // the album artist's
	Album, AlbumSort, MBAlbumID  string
	Genre                        string
	Year                         int
	Compilation                  bool
}

// ResolveTrackLinks upserts the album artist, the track artist and the album
// for l, returning the ids a track row should point at. The album artist drives
// album grouping; the track artist is the performer (they differ on
// compilations). Shared by the scanner and the admin tag editor so an edit
// links a track exactly the way a rescan would.
func (r *CatalogRepo) ResolveTrackLinks(ctx context.Context, l TrackLinks, now time.Time) (artistID, albumID string, err error) {
	albumArtist := firstNonEmpty(l.AlbumArtist, l.Artist)
	albumArtistID, err := r.UpsertArtist(ctx, models.Artist{
		ID:        uuid.NewString(),
		Name:      albumArtist,
		SortName:  firstNonEmpty(l.AlbumArtistSort, l.ArtistSort, albumArtist),
		MBID:      l.MBArtistID,
		CreatedAt: now,
	})
	if err != nil {
		return "", "", err
	}
	artistID = albumArtistID
	if l.Artist != "" && l.Artist != albumArtist {
		artistID, err = r.UpsertArtist(ctx, models.Artist{
			ID:        uuid.NewString(),
			Name:      l.Artist,
			SortName:  firstNonEmpty(l.ArtistSort, l.Artist),
			CreatedAt: now,
		})
		if err != nil {
			return "", "", err
		}
	}
	albumID, err = r.UpsertAlbum(ctx, models.Album{
		ID:            uuid.NewString(),
		Name:          l.Album,
		SortName:      firstNonEmpty(l.AlbumSort, l.Album),
		ArtistID:      albumArtistID,
		MBID:          l.MBAlbumID,
		Year:          l.Year,
		Genre:         l.Genre,
		IsCompilation: l.Compilation,
		CreatedAt:     now,
	})
	return artistID, albumID, err
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if v != "" {
			return v
		}
	}
	return ""
}

// GetAlbum returns one album.
func (r *CatalogRepo) GetAlbum(ctx context.Context, id string) (models.Album, error) {
	row := r.queryRow(ctx, albumSelect+` WHERE al.id=?`, id)
	a, err := scanAlbum(row)
	if errors.Is(err, sql.ErrNoRows) {
		return a, ErrNotFound
	}
	return a, err
}

// ListAlbumsByArtist returns the albums of an artist.
func (r *CatalogRepo) ListAlbumsByArtist(ctx context.Context, artistID string) ([]models.Album, error) {
	return r.listAlbums(ctx, albumSelect+` WHERE al.artist_id=? ORDER BY al.year, al.name`, artistID)
}

// AlbumListOptions controls getAlbumList2-style queries.
type AlbumListOptions struct {
	Type     string // newest, recent, frequent, random, alphabeticalByName, byGenre, byYear, starred
	Size     int
	Offset   int
	Genre    string
	FromYear int
	ToYear   int
	UserID   string // for starred/frequent/recent
	// Sort, when one of AlbumSortColumns, replaces the type's ordering (the
	// type's filter still applies); Desc reverses it.
	Sort string
	Desc bool
}

// AlbumSortColumns whitelists the album list's sort keys (column → SQL).
// Only these strings ever reach ORDER BY.
var AlbumSortColumns = map[string]string{
	"name":      "LOWER(al.name)",
	"artist":    "LOWER(ar.name)",
	"year":      "al.year",
	"created":   "al.created_at",
	"songCount": "song_count",
	"duration":  "duration",
	"playCount": "COALESCE(an.play_count, 0)",
}

// sortDirection renders an ORDER BY direction.
func sortDirection(desc bool) string {
	if desc {
		return " DESC"
	}
	return ""
}

// albumSortOrder is the album list's ORDER BY for a key of AlbumSortColumns;
// ok is false for any other key.
func albumSortOrder(key string, desc bool) (order string, ok bool) {
	col, ok := AlbumSortColumns[key]
	if !ok {
		return "", false
	}
	// Name then id break ties, so pages never overlap.
	return col + sortDirection(desc) + ", LOWER(al.name), al.id", true
}

// ListAlbums returns albums according to options (powers getAlbumList2).
func (r *CatalogRepo) ListAlbums(ctx context.Context, opt AlbumListOptions) ([]models.Album, error) {
	if opt.Size <= 0 {
		opt.Size = 10
	}
	order := "al.name"
	var join string
	var where []string
	var joinArgs []any
	var args []any

	// annotationJoin wires the per-user album annotations (play stats, rating,
	// starred) so the stat-based list types can sort/filter by them.
	annotationJoin := func(condition, ordering string) {
		join = ` JOIN annotations an ON an.item_type='album' AND an.item_id=al.id AND an.user_id=?`
		joinArgs = append(joinArgs, opt.UserID)
		if condition != "" {
			where = append(where, condition)
		}
		order = ordering
	}

	switch opt.Type {
	case "newest":
		order = "al.created_at DESC"
	case "alphabeticalByName", "":
		order = "al.name"
	case "alphabeticalByArtist":
		order = "ar.name, al.name"
	case "byYear":
		if opt.FromYear <= opt.ToYear {
			where = append(where, "al.year >= ? AND al.year <= ?")
			args = append(args, opt.FromYear, opt.ToYear)
			order = "al.year"
		} else {
			where = append(where, "al.year <= ? AND al.year >= ?")
			args = append(args, opt.FromYear, opt.ToYear)
			order = "al.year DESC"
		}
	case "byGenre":
		where = append(where, "al.genre = ?")
		args = append(args, opt.Genre)
	case "random":
		order = "RANDOM()"
	case "starred":
		annotationJoin("an.starred_at IS NOT NULL", "an.starred_at DESC")
	case "frequent":
		annotationJoin("an.play_count > 0", "an.play_count DESC, an.last_played DESC")
	case "recent":
		annotationJoin("an.last_played IS NOT NULL", "an.last_played DESC")
	case "highest":
		annotationJoin("an.rating > 0", "an.rating DESC, an.play_count DESC")
	}

	if sorted, ok := albumSortOrder(opt.Sort, opt.Desc); ok {
		if join == "" && opt.Sort == "playCount" {
			join = ` LEFT JOIN annotations an ON an.item_type='album' AND an.item_id=al.id AND an.user_id=?`
			joinArgs = append(joinArgs, opt.UserID)
		}
		order = sorted
	}

	q := albumSelect + join
	// Join args precede WHERE/limit args in the placeholder order.
	args = append(joinArgs, args...)
	if len(where) > 0 {
		q += " WHERE " + strings.Join(where, " AND ")
	}
	q += " ORDER BY " + order + " LIMIT ? OFFSET ?"
	args = append(args, opt.Size, opt.Offset)
	return r.listAlbums(ctx, q, args...)
}

func (r *CatalogRepo) listAlbums(ctx context.Context, q string, args ...any) ([]models.Album, error) {
	rows, err := r.query(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []models.Album
	for rows.Next() {
		a, err := scanAlbum(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// ---- Tracks ----

// trackSelect joins albums and artists — a JOIN melody can't express, so every
// read built on it (GetTrack, ListTracksBy*, ListUploadedBy, ListAllTracks,
// RandomTracks, Search, and the smart-playlist evaluator) stays hand-written.
const trackSelect = `
	SELECT t.id, t.title, t.album_id, al.name, t.artist_id, ar.name, t.track_no, t.disc_no,
	       t.composer, t.genre, t.year, t.duration, t.bitrate, t.path, t.suffix, t.content_type, t.size,
	       t.title_sort, t.work, t.movement_name, t.movement_no, t.lyrics, t.participants,
	       t.mbid, t.isrc, t.file_hash, t.cover_art, t.bpm, t.replaygain_track, t.replaygain_album,
	       t.remote, t.provider, t.uploaded_by, t.created_at, t.updated_at
	FROM tracks t JOIN albums al ON al.id = t.album_id JOIN artists ar ON ar.id = t.artist_id`

func scanTrack(s rowScanner) (models.Track, error) {
	var t models.Track
	var remote int
	var createdAt, updatedAt int64
	var participants string
	if err := s.Scan(&t.ID, &t.Title, &t.AlbumID, &t.AlbumName, &t.ArtistID, &t.ArtistName, &t.TrackNo, &t.DiscNo,
		&t.Composer, &t.Genre, &t.Year, &t.Duration, &t.BitRate, &t.Path, &t.Suffix, &t.ContentType, &t.Size,
		&t.TitleSort, &t.Work, &t.MovementName, &t.MovementNo, &t.Lyrics, &participants,
		&t.MBID, &t.ISRC, &t.FileHash, &t.CoverArt, &t.BPM, &t.ReplayGainTrack, &t.ReplayGainAlbum,
		&remote, &t.Provider, &t.UploadedBy, &createdAt, &updatedAt); err != nil {
		return t, err
	}
	if participants != "" {
		_ = json.Unmarshal([]byte(participants), &t.Participants)
	}
	t.Remote = remote != 0
	t.CreatedAt = db.FromMillis(createdAt)
	t.UpdatedAt = db.FromMillis(updatedAt)
	return t, nil
}

// marshalParticipants serializes track participants for the JSON column ("" when
// none, so the column stays empty rather than holding "null").
func marshalParticipants(p []models.Participant) string {
	if len(p) == 0 {
		return ""
	}
	b, err := json.Marshal(p)
	if err != nil {
		return ""
	}
	return string(b)
}

// UpsertTrack inserts or updates a track, matching by path, then MBID, then file
// hash so that renames preserve identity (and thus annotations).
func (r *CatalogRepo) UpsertTrack(ctx context.Context, t models.Track) (string, error) {
	existing, found, err := r.findTrackIdentity(ctx, t)
	if err != nil {
		return "", err
	}
	if found {
		_, err := r.bexec(ctx, r.mel.NewUpdate("tracks").
			Set("title", t.Title).Set("album_id", t.AlbumID).Set("artist_id", t.ArtistID).Set("track_no", t.TrackNo).
			Set("disc_no", t.DiscNo).Set("composer", t.Composer).Set("genre", t.Genre).Set("year", t.Year).Set("duration", t.Duration).
			Set("title_sort", t.TitleSort).Set("work", t.Work).Set("movement_name", t.MovementName).
			Set("movement_no", t.MovementNo).Set("lyrics", t.Lyrics).Set("participants", marshalParticipants(t.Participants)).
			Set("bitrate", t.BitRate).Set("path", t.Path).Set("suffix", t.Suffix).Set("content_type", t.ContentType).
			Set("size", t.Size).Set("mbid", t.MBID).Set("isrc", t.ISRC).Set("file_hash", t.FileHash).Set("cover_art", t.CoverArt).
			Set("bpm", t.BPM).Set("replaygain_track", t.ReplayGainTrack).Set("replaygain_album", t.ReplayGainAlbum).
			Set("remote", db.Bool(t.Remote)).Set("provider", t.Provider).Set("updated_at", db.Millis(t.UpdatedAt)).
			Where("id", "=", existing))
		return existing, err
	}
	_, err = r.bexec(ctx, r.mel.NewInsert("tracks").
		Set("id", t.ID).Set("title", t.Title).Set("album_id", t.AlbumID).Set("artist_id", t.ArtistID).
		Set("track_no", t.TrackNo).Set("disc_no", t.DiscNo).Set("composer", t.Composer).Set("genre", t.Genre).Set("year", t.Year).
		Set("title_sort", t.TitleSort).Set("work", t.Work).Set("movement_name", t.MovementName).
		Set("movement_no", t.MovementNo).Set("lyrics", t.Lyrics).Set("participants", marshalParticipants(t.Participants)).
		Set("duration", t.Duration).Set("bitrate", t.BitRate).Set("path", t.Path).Set("suffix", t.Suffix).
		Set("content_type", t.ContentType).Set("size", t.Size).Set("mbid", t.MBID).Set("isrc", t.ISRC).Set("file_hash", t.FileHash).
		Set("cover_art", t.CoverArt).Set("bpm", t.BPM).Set("replaygain_track", t.ReplayGainTrack).
		Set("replaygain_album", t.ReplayGainAlbum).Set("remote", db.Bool(t.Remote)).Set("provider", t.Provider).
		Set("created_at", db.Millis(t.CreatedAt)).Set("updated_at", db.Millis(t.UpdatedAt)))
	if err != nil {
		return "", err
	}
	return t.ID, nil
}

// findTrackIdentity locates an existing track that should be considered the same
// as t, preserving its id (and annotations). Order: exact path, MBID, file hash.
func (r *CatalogRepo) findTrackIdentity(ctx context.Context, t models.Track) (string, bool, error) {
	if t.Path != "" {
		var id string
		err := r.bqueryRow(ctx, r.mel.New("tracks").Select("id").Where("path", "=", t.Path)).Scan(&id)
		if err == nil {
			return id, true, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return "", false, err
		}
	}
	if t.MBID != "" {
		var id string
		err := r.bqueryRow(ctx, r.mel.New("tracks").Select("id").Where("mbid", "=", t.MBID)).Scan(&id)
		if err == nil {
			return id, true, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return "", false, err
		}
	}
	if t.FileHash != "" {
		var id string
		err := r.bqueryRow(ctx, r.mel.New("tracks").Select("id").Where("file_hash", "=", t.FileHash)).Scan(&id)
		if err == nil {
			return id, true, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return "", false, err
		}
	}
	return "", false, nil
}

// TrackExistsByMBIDOrHash reports whether a non-remote track with the given MBID
// or file hash already exists — used for strict on-demand dedup.
func (r *CatalogRepo) TrackExistsByMBIDOrHash(ctx context.Context, mbid, hash string) (string, bool, error) {
	if mbid != "" {
		var id string
		err := r.bqueryRow(ctx, r.mel.New("tracks").Select("id").
			Where("mbid", "=", mbid).Where("remote", "=", 0)).Scan(&id)
		if err == nil {
			return id, true, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return "", false, err
		}
	}
	if hash != "" {
		var id string
		err := r.bqueryRow(ctx, r.mel.New("tracks").Select("id").
			Where("file_hash", "=", hash).Where("remote", "=", 0)).Scan(&id)
		if err == nil {
			return id, true, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return "", false, err
		}
	}
	return "", false, nil
}

// FindByArtistTitle looks up a local, non-remote track by exact
// (case-insensitive) title and a full artist match in either direction — the
// same key a federated entry
// falls back to when it carries no mbid, so a track already in the catalog
// (e.g. manually uploaded, tagged without an mbid) is found before resorting
// to a remote provider search.
func (r *CatalogRepo) FindByArtistTitle(ctx context.Context, artist, title string) (models.Track, bool, error) {
	// Match both Unicode forms: tags/filenames written on macOS are often NFD
	// ("a" + combining grave) while provider/Spotify metadata is NFC ("à"), and
	// LOWER() compares bytes, so "Fille à Papa" would never match itself.
	candidates, err := r.listTracks(ctx, trackSelect+` WHERE t.remote=0
		AND LOWER(t.title) IN (LOWER(?), LOWER(?))`,
		norm.NFC.String(title), norm.NFD.String(title))
	if err != nil {
		return models.Track{}, false, err
	}
	// The title matches exactly; the artist must match fully in at least one
	// direction (see matching.ArtistOverlap), so a library filing a track under
	// its main artist ("Sindika") still matches a full credit ("Sindika, TRK.,
	// Ameka Zrai"), and the reverse.
	//
	// Same artist+title can legitimately exist more than once in a library
	// (an alternate version scanned alongside the original) — prefer whichever
	// isn't flagged as one by matching.VersionMarkerPenalty, the same
	// disambiguation core.ResolveBestRemoteMatch applies to remote candidates,
	// so a candidate can't dodge it just by already being local. An exact
	// artist match wins a tie.
	var best models.Track
	bestScore, found := 0, false
	for _, c := range candidates {
		if matching.ArtistOverlap(artist, c.ArtistName) < 1 {
			continue
		}
		score := matching.VersionMarkerPenalty(title, c.Title, c.AlbumName) * 2
		if !strings.EqualFold(norm.NFC.String(c.ArtistName), norm.NFC.String(artist)) {
			score++
		}
		if !found || score < bestScore {
			best, bestScore, found = c, score, true
		}
	}
	return best, found, nil
}

// GetTrack returns one track.
func (r *CatalogRepo) GetTrack(ctx context.Context, id string) (models.Track, error) {
	row := r.queryRow(ctx, trackSelect+` WHERE t.id=?`, id)
	t, err := scanTrack(row)
	if errors.Is(err, sql.ErrNoRows) {
		return t, ErrNotFound
	}
	return t, err
}

// ListUploadedBy returns the tracks a user uploaded ("local" library), newest
// first.
func (r *CatalogRepo) ListUploadedBy(ctx context.Context, userID string) ([]models.Track, error) {
	return r.listTracks(ctx, trackSelect+` WHERE t.uploaded_by=? ORDER BY t.created_at DESC`, userID)
}

// SetTrackOwner marks a track as uploaded by a user.
func (r *CatalogRepo) SetTrackOwner(ctx context.Context, trackID, userID string) error {
	_, err := r.bexec(ctx, r.mel.NewUpdate("tracks").Set("uploaded_by", userID).Where("id", "=", trackID))
	return err
}

// SetTrackTitle renames a track.
func (r *CatalogRepo) SetTrackTitle(ctx context.Context, trackID, title string) error {
	_, err := r.bexec(ctx, r.mel.NewUpdate("tracks").
		Set("title", title).Set("updated_at", db.Millis(time.Now())).Where("id", "=", trackID))
	return err
}

// AlbumTrackLink is a local track with its performer and album artist names.
type AlbumTrackLink struct {
	ID, Path, Artist, AlbumID, AlbumArtist string
	UpdatedAt                              time.Time
}

// TracksByAlbumName lists the local tracks on any album named name, with their
// performer and album artist (the scanner uses it to spot various-artists
// albums with no album-artist tag).
func (r *CatalogRepo) TracksByAlbumName(ctx context.Context, name string) ([]AlbumTrackLink, error) {
	rows, err := r.query(ctx, `SELECT t.id, t.path, ar.name, t.album_id, aa.name, t.updated_at
		FROM tracks t JOIN albums al ON al.id = t.album_id
		JOIN artists ar ON ar.id = t.artist_id JOIN artists aa ON aa.id = al.artist_id
		WHERE al.name = ? AND t.remote = 0`, name)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []AlbumTrackLink
	for rows.Next() {
		var l AlbumTrackLink
		var updated int64
		if err := rows.Scan(&l.ID, &l.Path, &l.Artist, &l.AlbumID, &l.AlbumArtist, &updated); err != nil {
			return nil, err
		}
		l.UpdatedAt = db.FromMillis(updated)
		out = append(out, l)
	}
	return out, rows.Err()
}

// SetTrackAlbum moves a track to another album.
func (r *CatalogRepo) SetTrackAlbum(ctx context.Context, trackID, albumID string) error {
	_, err := r.bexec(ctx, r.mel.NewUpdate("tracks").
		Set("album_id", albumID).Set("updated_at", db.Millis(time.Now())).Where("id", "=", trackID))
	return err
}

// MergeEmptyAlbum removes the album from once its last track has moved to the
// album into, handing over what users attached to it: stars, ratings and play
// stats (combined per user), shares and activity. No-op while from has tracks.
func (r *CatalogRepo) MergeEmptyAlbum(ctx context.Context, from, into string) error {
	return r.withTx(ctx, func(tx *sql.Tx) error {
		var tracks int
		if err := tx.QueryRowContext(ctx, r.rebind(`SELECT COUNT(*) FROM tracks WHERE album_id = ?`), from).Scan(&tracks); err != nil || tracks > 0 {
			return err
		}
		for _, st := range []struct {
			q    string
			args []any
		}{
			{`INSERT INTO annotations (user_id, item_type, item_id, starred_at, rating, play_count, last_played)
				SELECT user_id, item_type, CAST(? AS TEXT), starred_at, rating, play_count, last_played
				FROM annotations WHERE item_type = 'album' AND item_id = ?
				ON CONFLICT (user_id, item_type, item_id) DO UPDATE SET
					starred_at = COALESCE(annotations.starred_at, excluded.starred_at),
					rating = CASE WHEN excluded.rating > annotations.rating THEN excluded.rating ELSE annotations.rating END,
					play_count = annotations.play_count + excluded.play_count,
					last_played = CASE WHEN annotations.last_played IS NULL OR excluded.last_played > annotations.last_played
						THEN excluded.last_played ELSE annotations.last_played END`, []any{into, from}},
			{`DELETE FROM annotations WHERE item_type = 'album' AND item_id = ?`, []any{from}},
			{`UPDATE shares SET item_id = ? WHERE item_type = 'album' AND item_id = ?`, []any{into, from}},
			{`UPDATE activity_events SET item_id = ? WHERE item_type = 'album' AND item_id = ?`, []any{into, from}},
			{`DELETE FROM albums WHERE id = ?`, []any{from}},
		} {
			if _, err := tx.ExecContext(ctx, r.rebind(st.q), st.args...); err != nil {
				return err
			}
		}
		return nil
	})
}

// SetTrackCover points a track at a custom cover id (a file under coversDir).
func (r *CatalogRepo) SetTrackCover(ctx context.Context, trackID, coverArt string) error {
	_, err := r.bexec(ctx, r.mel.NewUpdate("tracks").
		Set("cover_art", coverArt).Set("updated_at", db.Millis(time.Now())).Where("id", "=", trackID))
	return err
}

// ListTracksByAlbum returns an album's tracks ordered by disc/track number.
func (r *CatalogRepo) ListTracksByAlbum(ctx context.Context, albumID string) ([]models.Track, error) {
	return r.listTracks(ctx, trackSelect+` WHERE t.album_id=? ORDER BY t.disc_no, t.track_no, t.title`, albumID)
}

// ListTracksByArtist returns an artist's tracks (powers getTopSongs/getMusicDirectory).
func (r *CatalogRepo) ListTracksByArtist(ctx context.Context, artistID string, limit int) ([]models.Track, error) {
	if limit <= 0 {
		limit = 50
	}
	return r.listTracks(ctx, trackSelect+` WHERE t.artist_id=? ORDER BY al.year, al.name, t.disc_no, t.track_no LIMIT ?`, artistID, limit)
}

// ListTracksByGenre returns tracks in a genre (powers getSongsByGenre).
func (r *CatalogRepo) ListTracksByGenre(ctx context.Context, genre string, count, offset int) ([]models.Track, error) {
	if count <= 0 {
		count = 10
	}
	return r.listTracks(ctx, trackSelect+` WHERE t.genre=? ORDER BY ar.name, al.name, t.disc_no, t.track_no LIMIT ? OFFSET ?`, genre, count, offset)
}

// ListTracksByYearRange returns tracks released in [fromYear, toYear) — powers
// the decade auto-playlists (internal/services/autoplaylists).
func (r *CatalogRepo) ListTracksByYearRange(ctx context.Context, fromYear, toYear, count, offset int) ([]models.Track, error) {
	if count <= 0 {
		count = 10
	}
	return r.listTracks(ctx, trackSelect+` WHERE t.year>=? AND t.year<? ORDER BY t.year, ar.name, al.name, t.disc_no, t.track_no LIMIT ? OFFSET ?`,
		fromYear, toYear, count, offset)
}

// TracksByIDs batch-fetches tracks by id, keyed by id (order not preserved —
// callers re-order by looking each id up). Public wrapper around the
// package-private tracksByIDs (see PlaylistRepo.Tracks/HallOfFameRepo.Entries),
// for callers outside persistence that already have an ordered id list (e.g. a
// "top tracks" or "forgotten favorites" personal list).
func (r *CatalogRepo) TracksByIDs(ctx context.Context, ids []string) (map[string]models.Track, error) {
	return tracksByIDs(ctx, r.base, ids)
}

// TrackListOptions controls the admin "all tracks" listing.
type TrackListOptions struct {
	Query  string // case-insensitive LIKE over title/artist/album
	Size   int
	Offset int
	// Sort is one of TrackSortColumns (default: newest first); Desc reverses it.
	Sort string
	Desc bool
	// UserID scopes the playCount sort to the caller's own plays.
	UserID string
}

// TrackSortColumns whitelists the track list's sort keys (column → SQL).
// Only these strings ever reach ORDER BY.
var TrackSortColumns = map[string]string{
	"title":     "LOWER(t.title)",
	"artist":    "LOWER(ar.name)",
	"album":     "LOWER(al.name)",
	"duration":  "t.duration",
	"year":      "t.year",
	"genre":     "LOWER(t.genre)",
	"track":     "t.track_no",
	"created":   "t.created_at",
	"playCount": "COALESCE(an.play_count, 0)",
}

// ListAllTracks returns downloaded (local) tracks, newest first, with optional
// search and pagination — powers the admin library management screen. Remote
// (not-yet-downloaded) provider placeholders are excluded. Built on trackSelect
// (a JOIN) with a LOWER(col) LIKE filter, so it stays hand-written.
func (r *CatalogRepo) ListAllTracks(ctx context.Context, opt TrackListOptions) ([]models.Track, error) {
	if opt.Size <= 0 {
		opt.Size = 50
	}
	q := trackSelect
	var args []any
	if opt.Sort == "playCount" {
		q += ` LEFT JOIN annotations an ON an.item_type='track' AND an.item_id=t.id AND an.user_id=?`
		args = append(args, opt.UserID)
	}
	where, filterArgs := trackFilter(opt.Query)
	q += where + " ORDER BY " + trackOrder(opt.Sort, opt.Desc) + " LIMIT ? OFFSET ?"
	args = append(append(args, filterArgs...), opt.Size, opt.Offset)
	return r.listTracks(ctx, q, args...)
}

// trackOrder is the track list's ORDER BY: a key of TrackSortColumns, newest
// first for any other key.
func trackOrder(key string, desc bool) string {
	col, ok := TrackSortColumns[key]
	if !ok {
		return "t.created_at DESC, t.title"
	}
	// Title then id break ties, so pages never overlap.
	return col + sortDirection(desc) + ", LOWER(t.title), t.id"
}

// trackFilter is the track list's WHERE: downloaded tracks, matching query
// over title, artist or album when set.
func trackFilter(query string) (string, []any) {
	if query == "" {
		return " WHERE t.remote=0", nil
	}
	like := "%" + strings.ToLower(query) + "%"
	return " WHERE t.remote=0 AND (LOWER(t.title) LIKE ? OR LOWER(ar.name) LIKE ? OR LOWER(al.name) LIKE ?)", []any{like, like, like}
}

// trackFrom is the tables under trackSelect, for the track list's counts.
const trackFrom = ` FROM tracks t JOIN albums al ON al.id = t.album_id JOIN artists ar ON ar.id = t.artist_id`

// CountTracks returns the number of downloaded tracks matching the same filter
// as ListAllTracks (for pagination totals).
func (r *CatalogRepo) CountTracks(ctx context.Context, query string) (int, error) {
	index, err := r.TrackIndex(ctx, TrackListOptions{Query: query})
	return index.Total, err
}

// Initial is where the rows starting with one character begin in a sorted
// list: Offset is the first one's position.
type Initial struct {
	Initial string
	Offset  int
}

// ListIndex is a sorted list's length and, for a text sort, where each
// initial starts in it (for jumping to a letter), in list order.
type ListIndex struct {
	Total    int
	Initials []Initial
}

// AlbumIndex is the index of the album list sorted by opt.Sort and opt.Desc,
// the whole list as ListAlbums returns it for alphabeticalByName. Only the text
// sorts (name, artist) have initials.
func (r *CatalogRepo) AlbumIndex(ctx context.Context, opt AlbumListOptions) (ListIndex, error) {
	order, _ := albumSortOrder(opt.Sort, opt.Desc)
	return r.listIndex(ctx, " FROM albums al JOIN artists ar ON ar.id = al.artist_id", textColumn(AlbumSortColumns, opt.Sort), order)
}

// TrackIndex is the index of ListAllTracks' list for opt (paging aside). Only
// the text sorts (title, artist, album, genre) have initials.
func (r *CatalogRepo) TrackIndex(ctx context.Context, opt TrackListOptions) (ListIndex, error) {
	where, args := trackFilter(opt.Query)
	return r.listIndex(ctx, trackFrom+where, textColumn(TrackSortColumns, opt.Sort), trackOrder(opt.Sort, opt.Desc), args...)
}

// textColumn is the SQL of a sort key when it sorts text (the LOWER() columns),
// "" otherwise.
func textColumn(columns map[string]string, key string) string {
	if col := columns[key]; strings.HasPrefix(col, "LOWER(") {
		return col
	}
	return ""
}

// listIndex counts the rows of from (FROM, JOINs and WHERE) and, when col is
// set, finds where each of its first characters starts once sorted by order. It
// numbers the rows with the list's own ORDER BY, so offsets stay exact under
// any database collation.
func (r *CatalogRepo) listIndex(ctx context.Context, from, col, order string, args ...any) (ListIndex, error) {
	var out ListIndex
	if col == "" {
		err := r.queryRow(ctx, "SELECT COUNT(*)"+from, args...).Scan(&out.Total)
		return out, err
	}
	rows, err := r.query(ctx, `SELECT first_char, MIN(pos), COUNT(*) FROM (
		SELECT COALESCE(SUBSTR(`+col+`, 1, 1), '') AS first_char, ROW_NUMBER() OVER (ORDER BY `+order+`) - 1 AS pos`+from+`
	) numbered GROUP BY first_char ORDER BY MIN(pos)`, args...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	out.Initials = []Initial{}
	for rows.Next() {
		var i Initial
		var n int
		if err := rows.Scan(&i.Initial, &i.Offset, &n); err != nil {
			return out, err
		}
		out.Initials = append(out.Initials, i)
		out.Total += n
	}
	return out, rows.Err()
}

// UpdateTrackMetadata edits a track's tag fields (admin). artistID and albumID
// come from ResolveTrackLinks; callers prune the albums/artists left empty.
func (r *CatalogRepo) UpdateTrackMetadata(ctx context.Context, id, title, genre string, year, trackNo, discNo int, artistID, albumID string) error {
	res, err := r.bexec(ctx, r.mel.NewUpdate("tracks").
		Set("title", title).Set("genre", genre).Set("year", year).Set("track_no", trackNo).Set("disc_no", discNo).
		Set("artist_id", artistID).Set("album_id", albumID).
		Set("updated_at", db.Millis(time.Now())).Where("id", "=", id))
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// DeleteTrackCascade removes a track and the rows that reference it but are not
// covered by an ON DELETE CASCADE foreign key (annotations, shares,
// activity_events, download_jobs). playlist_tracks and scrobbles cascade via FK.
// Stays hand-written: it runs inside a transaction (the builder helpers use the
// pool, not the tx).
func (r *CatalogRepo) DeleteTrackCascade(ctx context.Context, id string) error {
	_, err := r.deleteTrackCascade(ctx, id, `DELETE FROM tracks WHERE id=?`)
	return err
}

// DeleteLocalTrackCascade is DeleteTrackCascade for a file that vanished from
// disk: it only deletes a track that is still local, and reports whether it did.
// A track evicted meanwhile (now remote, keeping its stats) is left alone, even
// when the caller's view of it predates the eviction.
func (r *CatalogRepo) DeleteLocalTrackCascade(ctx context.Context, id string) (bool, error) {
	return r.deleteTrackCascade(ctx, id, `DELETE FROM tracks WHERE id=? AND remote=0`)
}

// deleteTrackCascade runs deleteTrack first, so its condition decides atomically
// whether the referencing rows go too.
func (r *CatalogRepo) deleteTrackCascade(ctx context.Context, id, deleteTrack string) (bool, error) {
	deleted := false
	err := r.withTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, r.rebind(deleteTrack), id)
		if err != nil {
			return err
		}
		if n, err := res.RowsAffected(); err != nil || n == 0 {
			return err
		}
		deleted = true
		for _, q := range []string{
			`DELETE FROM annotations WHERE item_type='track' AND item_id=?`,
			`DELETE FROM shares WHERE item_type='track' AND item_id=?`,
			`DELETE FROM activity_events WHERE item_type='track' AND item_id=?`,
			`DELETE FROM download_jobs WHERE track_id=?`,
		} {
			if _, err := tx.ExecContext(ctx, r.rebind(q), id); err != nil {
				return err
			}
		}
		return nil
	})
	return deleted && err == nil, err
}

// PruneEmptyAlbums deletes albums left with no tracks, then artists left with
// neither albums nor tracks, along with their annotations, shares and activity
// (item_id is polymorphic, so nothing cascades there). Only rows created before
// `before` are considered, so an album a concurrent ingest just inserted, and
// hasn't attached its track to yet, is never pruned out from under it.
func (r *CatalogRepo) PruneEmptyAlbums(ctx context.Context, before time.Time) (albums, artists int64, err error) {
	const emptyAlbum = `SELECT id FROM albums al WHERE al.created_at < ?
		AND NOT EXISTS (SELECT 1 FROM tracks t WHERE t.album_id = al.id)`
	const emptyArtist = `SELECT id FROM artists ar WHERE ar.created_at < ?
		AND NOT EXISTS (SELECT 1 FROM albums al WHERE al.artist_id = ar.id)
		AND NOT EXISTS (SELECT 1 FROM tracks t WHERE t.artist_id = ar.id)`
	cutoff := db.Millis(before)
	err = r.withTx(ctx, func(tx *sql.Tx) error {
		prune := func(itemType, table, ids string) (int64, error) {
			for _, ref := range []string{"annotations", "shares", "activity_events"} {
				q := `DELETE FROM ` + ref + ` WHERE item_type='` + itemType + `' AND item_id IN (` + ids + `)`
				if _, err := tx.ExecContext(ctx, r.rebind(q), cutoff); err != nil {
					return 0, err
				}
			}
			res, err := tx.ExecContext(ctx, r.rebind(`DELETE FROM `+table+` WHERE id IN (`+ids+`)`), cutoff)
			if err != nil {
				return 0, err
			}
			return res.RowsAffected()
		}
		// Albums first: an artist only becomes empty once its albums are gone.
		var err error
		if albums, err = prune("album", "albums", emptyAlbum); err != nil {
			return err
		}
		artists, err = prune("artist", "artists", emptyArtist)
		return err
	})
	return albums, artists, err
}

// RandomTracks returns up to count random tracks, optionally filtered by genre
// and/or year range (powers getRandomSongs). Built on trackSelect (a JOIN) and
// ordered by RANDOM(), neither expressible by melody, so it stays hand-written.
func (r *CatalogRepo) RandomTracks(ctx context.Context, count int, genre string, fromYear, toYear int) ([]models.Track, error) {
	if count <= 0 {
		count = 10
	}
	q := trackSelect
	var where []string
	var args []any
	if genre != "" {
		where = append(where, "t.genre=?")
		args = append(args, genre)
	}
	if fromYear > 0 {
		where = append(where, "t.year >= ?")
		args = append(args, fromYear)
	}
	if toYear > 0 {
		where = append(where, "t.year <= ?")
		args = append(args, toYear)
	}
	if len(where) > 0 {
		q += " WHERE " + strings.Join(where, " AND ")
	}
	q += " ORDER BY RANDOM() LIMIT ?"
	args = append(args, count)
	return r.listTracks(ctx, q, args...)
}

// ListArtistsNeedingImage returns artists without cover art that have not yet
// been checked for an avatar (powers the artist-image enrichment loop).
func (r *CatalogRepo) ListArtistsNeedingImage(ctx context.Context, limit int) ([]models.Artist, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := r.bquery(ctx, r.mel.New("artists").Select("id", "name", "mbid").
		Where("cover_art", "=", "").Where("image_checked", "=", 0).OrderBy("name", "").Limit(limit))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []models.Artist
	for rows.Next() {
		var a models.Artist
		if err := rows.Scan(&a.ID, &a.Name, &a.MBID); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// SetArtistCover sets an artist's cover art id and marks it image-checked.
func (r *CatalogRepo) SetArtistCover(ctx context.Context, id, coverArt string) error {
	_, err := r.bexec(ctx, r.mel.NewUpdate("artists").
		Set("cover_art", coverArt).Set("image_checked", 1).Where("id", "=", id))
	return err
}

// MarkArtistImageChecked flags an artist as checked (even when no image was
// found) so the enrichment loop does not retry it indefinitely.
func (r *CatalogRepo) MarkArtistImageChecked(ctx context.Context, id string) error {
	_, err := r.bexec(ctx, r.mel.NewUpdate("artists").Set("image_checked", 1).Where("id", "=", id))
	return err
}

// ListTracksNeedingMBID returns tracks with no MusicBrainz id that have not
// yet been checked (powers the MusicBrainz enrichment loop). Full track rows
// are returned (not just the id) since the loop needs ISRC for a precise
// lookup and title/artist for a text-search fallback when there's no ISRC.
func (r *CatalogRepo) ListTracksNeedingMBID(ctx context.Context, limit int) ([]models.Track, error) {
	if limit <= 0 {
		limit = 50
	}
	return r.listTracks(ctx, trackSelect+` WHERE t.mbid='' AND t.mb_checked=0 LIMIT ?`, limit)
}

// SetTrackMBID sets a track's MusicBrainz recording id and marks it checked.
func (r *CatalogRepo) SetTrackMBID(ctx context.Context, id, mbid string) error {
	_, err := r.bexec(ctx, r.mel.NewUpdate("tracks").Set("mbid", mbid).Set("mb_checked", 1).Where("id", "=", id))
	return err
}

// MarkTrackMBIDChecked flags a track as checked (even when MusicBrainz had no
// match) so the enrichment loop does not retry it indefinitely.
func (r *CatalogRepo) MarkTrackMBIDChecked(ctx context.Context, id string) error {
	_, err := r.bexec(ctx, r.mel.NewUpdate("tracks").Set("mb_checked", 1).Where("id", "=", id))
	return err
}

// SetTrackISRC backfills a track's ISRC (e.g. once MusicBrainz.LookupISRC
// resolves one for a track that was matched by text search rather than by
// ISRC in the first place).
func (r *CatalogRepo) SetTrackISRC(ctx context.Context, id, isrc string) error {
	_, err := r.bexec(ctx, r.mel.NewUpdate("tracks").Set("isrc", isrc).Where("id", "=", id))
	return err
}

// FindArtistByName returns an artist by exact name (powers getTopSongs).
func (r *CatalogRepo) FindArtistByName(ctx context.Context, name string) (models.Artist, error) {
	row := r.bqueryRow(ctx, r.mel.New("artists").
		Select("id", "name", "sort_name", "mbid", "cover_art", "created_at").Where("name", "=", name))
	a, err := scanArtist(row)
	if errors.Is(err, sql.ErrNoRows) {
		return a, ErrNotFound
	}
	return a, err
}

func (r *CatalogRepo) listTracks(ctx context.Context, q string, args ...any) ([]models.Track, error) {
	rows, err := r.query(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []models.Track
	for rows.Next() {
		t, err := scanTrack(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// ProviderTracksToEvict returns provider-downloaded tracks eligible for cleanup:
// a track that is the result of a completed download job AND has no reason to be
// kept: not starred (by anyone, the track itself or its album), not played since
// `playedSince`, and not in any playlist. Manually-scanned tracks (no download
// job) and already-evicted (remote) tracks are never returned.
// Kept as one raw block: melody's WhereRaw could wrap each EXISTS, but the
// multi-clause predicate reads better written out as SQL.
func (r *CatalogRepo) ProviderTracksToEvict(ctx context.Context, playedSince time.Time) ([]models.Track, error) {
	rows, err := r.query(ctx, `
		SELECT t.id, t.path FROM tracks t
		WHERE t.remote=0
		  AND EXISTS (SELECT 1 FROM download_jobs dj WHERE dj.track_id=t.id AND dj.status='completed')
		  AND NOT EXISTS (SELECT 1 FROM annotations a WHERE a.item_type='track' AND a.item_id=t.id AND a.starred_at IS NOT NULL)
		  AND NOT EXISTS (SELECT 1 FROM annotations a WHERE a.item_type='track' AND a.item_id=t.id AND a.last_played IS NOT NULL AND a.last_played >= ?)
		  AND NOT EXISTS (SELECT 1 FROM playlist_tracks pt WHERE pt.track_id=t.id)
		  AND NOT EXISTS (SELECT 1 FROM annotations a WHERE a.item_type='album' AND a.item_id=t.album_id AND a.starred_at IS NOT NULL)`,
		db.Millis(playedSince))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []models.Track
	for rows.Next() {
		var t models.Track
		if err := rows.Scan(&t.ID, &t.Path); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// MarkTrackEvicted turns a downloaded track back into a remote one after its file
// was evicted. The row keeps its id, path and annotations: re-downloading to the
// same path matches it again (findTrackIdentity) and flips it back to local.
func (r *CatalogRepo) MarkTrackEvicted(ctx context.Context, id string) error {
	_, err := r.bexec(ctx, r.mel.NewUpdate("tracks").Set("remote", 1).
		Set("updated_at", db.Millis(time.Now())).Where("id", "=", id))
	return err
}

// DeleteTrack removes a track by id.
func (r *CatalogRepo) DeleteTrack(ctx context.Context, id string) error {
	_, err := r.bexec(ctx, r.mel.NewDelete("tracks").Where("id", "=", id))
	return err
}

// AllTrackPaths returns the set of known local track paths (for scan pruning).
func (r *CatalogRepo) AllTrackPaths(ctx context.Context) (map[string]string, error) {
	rows, err := r.bquery(ctx, r.mel.New("tracks").Select("id", "path").
		Where("path", "<>", "").Where("remote", "=", 0))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]string)
	for rows.Next() {
		var id, path string
		if err := rows.Scan(&id, &path); err != nil {
			return nil, err
		}
		out[path] = id
	}
	return out, rows.Err()
}

// ScannedFile is an audio file as the scanner last read it, with the local
// track it belongs to.
type ScannedFile struct {
	Path      string
	Signature string
	TrackID   string
	// TrackPath differs from Path when identical files share one track.
	TrackPath   string
	AlbumID     string
	AlbumArtist string
}

// ScannedFiles returns the files already read into a local track, by path.
func (r *CatalogRepo) ScannedFiles(ctx context.Context) (map[string]ScannedFile, error) {
	rows, err := r.query(ctx, `SELECT f.path, f.signature, t.id, t.path, t.album_id, aa.name
		FROM scanned_files f JOIN tracks t ON t.id = f.track_id
		JOIN albums al ON al.id = t.album_id JOIN artists aa ON aa.id = al.artist_id
		WHERE t.remote = 0`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]ScannedFile)
	for rows.Next() {
		var f ScannedFile
		if err := rows.Scan(&f.Path, &f.Signature, &f.TrackID, &f.TrackPath, &f.AlbumID, &f.AlbumArtist); err != nil {
			return nil, err
		}
		out[f.Path] = f
	}
	return out, rows.Err()
}

// SaveScannedFile records that path was read with this signature into trackID.
func (r *CatalogRepo) SaveScannedFile(ctx context.Context, path, signature, trackID string) error {
	_, err := r.exec(ctx, `INSERT INTO scanned_files (path, signature, track_id) VALUES (?, ?, ?)
		ON CONFLICT(path) DO UPDATE SET signature = excluded.signature, track_id = excluded.track_id`,
		path, signature, trackID)
	return err
}

// DeleteScannedFile forgets a file that is gone.
func (r *CatalogRepo) DeleteScannedFile(ctx context.Context, path string) error {
	_, err := r.exec(ctx, `DELETE FROM scanned_files WHERE path = ?`, path)
	return err
}

// Search performs a simple LIKE search across artists, albums and tracks. The
// LOWER(col) LIKE filters (plus JOIN/subquery columns) can't be expressed by
// melody, so these queries stay hand-written. A count of 0 skips that type's
// query entirely (rather than running it with LIMIT 0) — how a type filter
// (see internal/api/immerle/browse.go's searchCounts) avoids querying types
// the caller didn't ask for.
func (r *CatalogRepo) Search(ctx context.Context, q string, artistCount, albumCount, songCount int) ([]models.Artist, []models.Album, []models.Track, error) {
	like := "%" + strings.ToLower(q) + "%"

	var artists []models.Artist
	if artistCount > 0 {
		artRows, err := r.query(ctx, `
			SELECT a.id, a.name, a.sort_name, a.mbid, `+artistCoverColumn+`, a.created_at,
			       (SELECT COUNT(*) FROM albums al WHERE al.artist_id = a.id)
			FROM artists a WHERE LOWER(a.name) LIKE ? ORDER BY a.name LIMIT ?`, like, artistCount)
		if err != nil {
			return nil, nil, nil, err
		}
		for artRows.Next() {
			var a models.Artist
			var createdAt int64
			if err := artRows.Scan(&a.ID, &a.Name, &a.SortName, &a.MBID, &a.CoverArt, &createdAt, &a.AlbumCount); err != nil {
				artRows.Close()
				return nil, nil, nil, err
			}
			artists = append(artists, a)
		}
		if err := artRows.Err(); err != nil {
			artRows.Close()
			return nil, nil, nil, err
		}
		artRows.Close()
	}

	var albums []models.Album
	if albumCount > 0 {
		var err error
		albums, err = r.listAlbums(ctx, albumSelect+` WHERE LOWER(al.name) LIKE ? ORDER BY al.name LIMIT ?`, like, albumCount)
		if err != nil {
			return nil, nil, nil, err
		}
	}

	var tracks []models.Track
	if songCount > 0 {
		var err error
		tracks, err = r.listTracks(ctx, trackSelect+` WHERE LOWER(t.title) LIKE ? ORDER BY t.title LIMIT ?`, like, songCount)
		if err != nil {
			return nil, nil, nil, err
		}
	}
	return artists, albums, tracks, nil
}

// Stats reports catalog cardinalities.
func (r *CatalogRepo) Stats(ctx context.Context) (artists, albums, tracks int, err error) {
	if err = r.bqueryRow(ctx, r.mel.New("artists").Select("COUNT(*)")).Scan(&artists); err != nil {
		return
	}
	if err = r.bqueryRow(ctx, r.mel.New("albums").Select("COUNT(*)")).Scan(&albums); err != nil {
		return
	}
	err = r.bqueryRow(ctx, r.mel.New("tracks").Select("COUNT(*)")).Scan(&tracks)
	return
}

// Totals reports the aggregate on-disk size (bytes) and duration (seconds) of the
// local library, summed from the indexed tracks.
func (r *CatalogRepo) Totals(ctx context.Context) (sizeBytes, durationSeconds int64, err error) {
	// The two aggregates are raw select expressions; melody passes them through
	// verbatim, so the generated SQL is identical.
	err = r.bqueryRow(ctx, r.mel.New("tracks").
		Select("COALESCE(SUM(size),0)", "COALESCE(SUM(duration),0)")).Scan(&sizeBytes, &durationSeconds)
	return
}
