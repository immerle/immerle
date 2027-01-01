package immerle

import (
	"context"
	"errors"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	chi "github.com/go-chi/chi/v5"

	"github.com/immerle/immerle/internal/core"
	"github.com/immerle/immerle/internal/integrations/spotifyweb"
	"github.com/immerle/immerle/internal/lib/lyrics"
	"github.com/immerle/immerle/internal/lib/matching"
	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/persistence"
)

// catalogRoutes mounts catalog browse and search, favorites, ratings,
// scrobbles, sonic radio and library stats, plus the admin scans and track
// management. Admin routes go on admin, which is already under /admin and
// admin-only.
func (h *Handler) catalogRoutes(r, admin chi.Router) {
	r.Get("/artists", h.handleListArtists)
	r.Get("/artists/{id}", h.handleGetArtist)
	r.Get("/artists/{id}/top-songs", h.handleArtistTopSongs)
	r.Get("/albums", h.handleListAlbums)
	r.Get("/albums/index", h.handleAlbumIndex)
	r.Get("/albums/{id}", h.handleGetAlbum)
	r.Get("/songs", h.handleSongsByGenre)
	r.Get("/songs/index", h.handleSongIndex)
	r.Get("/songs/radio", h.handleSonicRadio)
	r.Post("/songs/autodj", h.handleAutoDJ)
	r.Get("/songs/{id}", h.handleGetSong)
	r.Get("/songs/{id}/sonic", h.handleSongSonic)
	r.Get("/songs/{id}/local", h.handleGetSongLocalStatus)
	r.Get("/songs/{id}/lyrics", h.handleGetSongLyrics)
	r.Get("/songs/{id}/stream-url", h.handleStreamURL)
	r.Get("/genres", h.handleGetGenres)
	r.Get("/search", h.handleSearch)
	r.Get("/me/favorites", h.handleFavorites)
	r.Put("/songs/{id}/star", h.handleStarSong)
	r.Delete("/songs/{id}/star", h.handleUnstarSong)
	r.Put("/albums/{id}/star", h.handleStarAlbum)
	r.Delete("/albums/{id}/star", h.handleUnstarAlbum)
	r.Put("/artists/{id}/star", h.handleStarArtist)
	r.Delete("/artists/{id}/star", h.handleUnstarArtist)
	r.Put("/songs/{id}/rating", h.handleSetRating)
	r.Delete("/songs/{id}/rating", h.handleClearRating)
	r.Put("/albums/{id}/rating", h.handleSetRating)
	r.Delete("/albums/{id}/rating", h.handleClearRating)
	r.Put("/artists/{id}/rating", h.handleSetRating)
	r.Delete("/artists/{id}/rating", h.handleClearRating)
	r.Post("/scrobbles", h.handleScrobble)
	r.Get("/library/stats", h.handleLibraryStats)

	admin.Get("/library/scan", h.handleScanStatus)
	admin.Post("/library/scan", h.handleStartScan)
	admin.Get("/tracks", h.handleAdminTracks)
	admin.Patch("/tracks", h.handleAdminTracksBulkUpdate)
	admin.Patch("/tracks/{id}", h.handleAdminTrackUpdate)
	admin.Put("/tracks/{id}/cover", h.handleAdminTrackCover)
	admin.Delete("/tracks/{id}", h.handleAdminTrackDelete)
	admin.Get("/sonic", h.handleSonicStatus)
	admin.Get("/sonic/duplicates", h.handleSonicDuplicates)
}

// lyricsView is a track's lyrics, plain or synced. When synced, every line
// carries a startMs (playback offset in milliseconds) so a client can highlight
// the current line (karaoke).
type lyricsView struct {
	Synced bool        `json:"synced"`
	Lines  []lyricLine `json:"lines" validate:"required"`
}

// lyricLine is one lyrics line; StartMs is omitted for unsynced lyrics.
type lyricLine struct {
	StartMs int64  `json:"startMs,omitempty" validate:"optional"`
	Text    string `json:"text"`
}

// intQuery reads a query parameter as an int, returning def when absent or
// malformed.
func intQuery(r *http.Request, name string, def int) int {
	v := r.URL.Query().Get(name)
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return def
	}
	if n < 0 {
		// Negative sizes/offsets are meaningless for pagination; clamp to 0
		// (atoiDefault in tracks.go rejects them the same way).
		return 0
	}
	return n
}

// This file exposes the catalog browse resources (artists, albums) over the
// shared core.LibraryService — the same business logic the Subsonic handler
// uses, rendered as native REST resources.

// artistView is the REST representation of an artist. Albums is populated only
// on the single-artist resource.
type artistView struct {
	ID         string      `json:"id"`
	Name       string      `json:"name"`
	AlbumCount int         `json:"albumCount"`
	CoverArt   string      `json:"coverArt,omitempty" validate:"optional"`
	Starred    *time.Time  `json:"starred,omitempty" validate:"optional"`
	Albums     []albumView `json:"albums,omitempty" validate:"optional"`
}

// albumView is the REST representation of an album. Tracks is populated on the
// single-album resource (and on an artist's albums when songs are requested).
type albumView struct {
	ID        string     `json:"id"`
	Name      string     `json:"name"`
	Artist    string     `json:"artist"`
	ArtistID  string     `json:"artistId"`
	CoverArt  string     `json:"coverArt,omitempty" validate:"optional"`
	SongCount int        `json:"songCount"`
	Duration  int        `json:"duration"`
	Year      int        `json:"year,omitempty" validate:"optional"`
	Genre     string     `json:"genre,omitempty" validate:"optional"`
	Starred   *time.Time `json:"starred,omitempty" validate:"optional"`
	PlayCount int        `json:"playCount,omitempty" validate:"optional"`
	Created   *time.Time `json:"created,omitempty" validate:"optional"`
	Tracks    []songView `json:"tracks,omitempty" validate:"optional"`
}

func toArtistView(a models.Artist, ann *models.Annotation, albums []albumView) artistView {
	v := artistView{ID: a.ID, Name: a.Name, AlbumCount: a.AlbumCount, CoverArt: a.CoverArt, Albums: albums}
	if ann != nil {
		v.Starred = ann.Starred
	}
	return v
}

func toAlbumView(a models.Album, ann *models.Annotation, tracks []songView) albumView {
	v := albumView{
		ID: a.ID, Name: a.Name, Artist: a.ArtistName, ArtistID: a.ArtistID,
		CoverArt: coverIDForAlbum(a), SongCount: a.SongCount, Duration: a.Duration,
		Year: a.Year, Genre: a.Genre, Tracks: tracks,
	}
	if !a.CreatedAt.IsZero() {
		v.Created = &a.CreatedAt
	}
	if ann != nil {
		v.Starred = ann.Starred
		v.PlayCount = ann.PlayCount
	}
	return v
}

// coverIDForAlbum falls back to the album's own id when there's no cached
// cover, so the cover service can resolve embedded/sidecar art live from one
// of its tracks (stream.CoverService.resolveOriginal) — same fallback as
// toSongView and Subsonic's coverIDForAlbum (internal/api/subsonic/convert.go).
// Without it, albums with only embedded art show no cover anywhere.
func coverIDForAlbum(a models.Album) string {
	if a.CoverArt != "" {
		return a.CoverArt
	}
	return a.ID
}

// List wrappers: each array is built with make (or songList), never null.

type artistListView struct {
	Artists []artistView `json:"artists" validate:"required"`
}

type albumListView struct {
	Albums []albumView `json:"albums" validate:"required"`
}

type genreListView struct {
	Genres []genreView `json:"genres" validate:"required"`
}

func albumEntriesToView(entries []core.AlbumEntry) []albumView {
	out := make([]albumView, 0, len(entries))
	for _, e := range entries {
		out = append(out, toAlbumView(e.Album, e.Annotation, trackEntriesToSongViews(e.Tracks)))
	}
	return out
}

func trackEntriesToSongViews(entries []core.TrackEntry) []songView {
	if len(entries) == 0 {
		return nil
	}
	out := make([]songView, 0, len(entries))
	for _, e := range entries {
		out = append(out, toSongViewAnnotated(e.Track, e.Annotation))
	}
	return out
}

// toSongViewAnnotated is toSongView plus the caller's per-user annotation state
// (star/rating/play count). A nil annotation leaves those fields empty.
func toSongViewAnnotated(t models.Track, ann *models.Annotation) songView {
	v := toSongView(t)
	if ann != nil {
		v.Starred = ann.Starred
		v.Rating = ann.Rating
		v.PlayCount = ann.PlayCount
	}
	return v
}

// annPtr returns a pointer to the annotation for id, or nil when absent.
func annPtr(m map[string]models.Annotation, id string) *models.Annotation {
	if a, ok := m[id]; ok {
		return &a
	}
	return nil
}

// writeServiceError maps an application-layer error from core to the native
// error envelope and an HTTP status; unexpected errors become a 500.
func writeServiceError(w http.ResponseWriter, err error) {
	var invalid *core.ValidationError
	switch {
	case errors.As(err, &invalid):
		fields := make([]fieldError, len(invalid.Fields))
		for i, f := range invalid.Fields {
			fields[i] = fieldError{Field: f.Field, Message: f.Message}
		}
		writeValidation(w, fields)
	case errors.Is(err, core.ErrTooManyAttempts):
		writeError(w, http.StatusTooManyRequests, "too_many_attempts", core.ErrTooManyAttempts.Error())
	case errors.Is(err, persistence.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found", "resource not found")
	case errors.Is(err, core.ErrForbidden):
		writeError(w, http.StatusForbidden, "forbidden", "not authorized")
	case errors.Is(err, core.ErrUnauthorized):
		writeError(w, http.StatusUnauthorized, "unauthorized", "authentication required")
	default:
		writeInternal(w, err)
	}
}

// handleListArtists lists every artist with the caller's starred state.
//
// @Summary      List artists
// @Description  Returns every artist in the catalog with the caller's per-artist starred state.
// @Tags         catalog
// @Security     BearerAuth
// @Produce      json
// @Success      200  {object}  artistListView
// @Failure      401  {object}  errorResponse
// @Router       /artists [get]
func (h *Handler) handleListArtists(w http.ResponseWriter, r *http.Request) {
	artists, starred, err := h.Services.Library.Artists(r.Context(), userFrom(r.Context()).ID)
	if err != nil {
		writeServiceError(w, err)
		return
	}
	out := make([]artistView, 0, len(artists))
	for _, a := range artists {
		out = append(out, toArtistView(a, annPtr(starred, a.ID), nil))
	}
	writeResource(w, http.StatusOK, artistListView{Artists: out})
}

// handleGetArtist returns one artist with its albums.
//
// @Summary      Get artist
// @Description  Returns an artist with its (local + remote) albums. With ?songs=true each album's tracks are inlined.
// @Tags         catalog
// @Security     BearerAuth
// @Produce      json
// @Param        id    path   string  true   "Artist id"
// @Param        songs query  bool    false  "Inline each album's tracks"
// @Success      200  {object}  artistView
// @Failure      401  {object}  errorResponse
// @Failure      404  {object}  errorResponse
// @Router       /artists/{id} [get]
func (h *Handler) handleGetArtist(w http.ResponseWriter, r *http.Request) {
	res, err := h.Services.Library.GetArtist(r.Context(), userFrom(r.Context()).ID, pathParam(r, "id"), r.URL.Query().Get("songs") == "true")
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeResource(w, http.StatusOK, toArtistView(res.Artist, res.Annotation, albumEntriesToView(res.Albums)))
}

// handleArtistTopSongs returns an artist's tracks, most played first.
//
// @Summary      List an artist's top songs
// @Description  Returns the artist's tracks ranked by the caller's own play count. Tracks never played come last, with no playCount.
// @Tags         catalog
// @Security     BearerAuth
// @Produce      json
// @Param        id     path   string  true   "Artist id"
// @Param        count  query  int     false  "Maximum number of songs"  default(10)
// @Success      200  {object}  songListView
// @Failure      401  {object}  errorResponse
// @Router       /artists/{id}/top-songs [get]
func (h *Handler) handleArtistTopSongs(w http.ResponseWriter, r *http.Request) {
	tracks := h.Services.Library.ArtistTopSongs(r.Context(), userFrom(r.Context()).ID, pathParam(r, "id"), intQuery(r, "count", 10))
	writeResource(w, http.StatusOK, songList(trackEntriesToSongViews(tracks)))
}

// handleGetAlbum returns one album with its merged tracklist.
//
// @Summary      Get album
// @Description  Returns an album with its merged (local + remote) tracklist.
// @Tags         catalog
// @Security     BearerAuth
// @Produce      json
// @Param        id   path   string  true  "Album id"
// @Success      200  {object}  albumView
// @Failure      401  {object}  errorResponse
// @Failure      404  {object}  errorResponse
// @Router       /albums/{id} [get]
func (h *Handler) handleGetAlbum(w http.ResponseWriter, r *http.Request) {
	res, err := h.Services.Library.GetAlbum(r.Context(), userFrom(r.Context()).ID, pathParam(r, "id"))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeResource(w, http.StatusOK, toAlbumView(res.Album, res.Annotation, trackEntriesToSongViews(res.Tracks)))
}

// handleGetSong returns a single track.
//
// @Summary      Get song
// @Description  Returns a single track by id.
// @Tags         catalog
// @Security     BearerAuth
// @Produce      json
// @Param        id   path   string  true  "Track id"
// @Success      200  {object}  songView
// @Failure      401  {object}  errorResponse
// @Failure      404  {object}  errorResponse
// @Router       /songs/{id} [get]
func (h *Handler) handleGetSong(w http.ResponseWriter, r *http.Request) {
	te, err := h.Services.Library.Song(r.Context(), userFrom(r.Context()).ID, pathParam(r, "id"))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeResource(w, http.StatusOK, toSongViewAnnotated(te.Track, te.Annotation))
}

// songLocalStatusView reports whether a remote (on-demand) track has finished
// downloading in the background, with the resolved local song when it has.
type songLocalStatusView struct {
	Local bool      `json:"local"`
	Song  *songView `json:"song,omitempty" validate:"optional"`
}

// handleGetSongLocalStatus reports whether a remote track has finished
// downloading, without triggering one — lets the player upgrade a still-
// progressive-streaming track to the seekable local one once ready, instead
// of requiring a replay. A non-remote id just reports local=false, not an error.
//
// @Summary      Check whether a remote track has finished downloading
// @Description  Read-only, never downloads. Poll this while playing a remote (not-yet-local) track to know when it's safe to seek.
// @Tags         catalog
// @Security     BearerAuth
// @Produce      json
// @Param        id   path   string  true  "Track id (remote or local)"
// @Success      200  {object}  songLocalStatusView
// @Failure      401  {object}  errorResponse
// @Router       /songs/{id}/local [get]
func (h *Handler) handleGetSongLocalStatus(w http.ResponseWriter, r *http.Request) {
	if h.OnDemand != nil {
		if localID, ok := h.OnDemand.LocalTrackIDForRemote(r.Context(), pathParam(r, "id")); ok {
			// An evicted track maps to its row but has no file yet: not seekable.
			if te, err := h.Services.Library.Song(r.Context(), userFrom(r.Context()).ID, localID); err == nil && !te.Track.Remote {
				view := toSongViewAnnotated(te.Track, te.Annotation)
				writeResource(w, http.StatusOK, songLocalStatusView{Local: true, Song: &view})
				return
			}
		}
	}
	writeResource(w, http.StatusOK, songLocalStatusView{Local: false})
}

// handleGetSongLyrics returns a track's lyrics, parsed into plain or synced lines.
//
// @Summary      Get song lyrics
// @Description  Returns a track's lyrics. When the stored tags carry [mm:ss.xx] timestamps the document is "synced" and every line has a startMs (ms).
// @Tags         catalog
// @Security     BearerAuth
// @Produce      json
// @Param        id   path   string  true  "Track id"
// @Success      200  {object}  lyricsView
// @Failure      401  {object}  errorResponse
// @Failure      404  {object}  errorResponse
// @Router       /songs/{id}/lyrics [get]
func (h *Handler) handleGetSongLyrics(w http.ResponseWriter, r *http.Request) {
	text, err := h.Services.Library.Lyrics(r.Context(), pathParam(r, "id"))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	doc := lyrics.Parse(text)
	out := lyricsView{Synced: doc.Synced, Lines: make([]lyricLine, 0, len(doc.Lines))}
	for _, l := range doc.Lines {
		out.Lines = append(out.Lines, lyricLine{StartMs: l.StartMs, Text: l.Text})
	}
	writeResource(w, http.StatusOK, out)
}

// handleListAlbums returns a list of albums by the requested criteria.
//
// @Summary      List albums
// @Description  Returns albums filtered/sorted by type (newest, recent, frequent, random, alphabeticalByName, byGenre, byYear, starred) with paging.
// @Tags         catalog
// @Security     BearerAuth
// @Produce      json
// @Param        type      query  string  false  "List type"  default(alphabeticalByName)
// @Param        size      query  int     false  "Page size"  default(10)
// @Param        offset    query  int     false  "Offset"
// @Param        genre     query  string  false  "Genre (for byGenre)"
// @Param        fromYear  query  int     false  "From year (for byYear)"
// @Param        toYear    query  int     false  "To year (for byYear)"
// @Param        sort      query  string  false  "Sort key, replaces the type's ordering"  Enums(name, artist, year, created, songCount, duration, playCount)
// @Param        order     query  string  false  "Sort order"  Enums(asc, desc)
// @Success      200  {object}  albumListView
// @Failure      400  {object}  errorResponse
// @Failure      401  {object}  errorResponse
// @Router       /albums [get]
func (h *Handler) handleListAlbums(w http.ResponseWriter, r *http.Request) {
	sortKey, desc, ok := sortParams(w, r, persistence.AlbumSortColumns)
	if !ok {
		return
	}
	albums, err := h.Services.Library.AlbumList(r.Context(), persistence.AlbumListOptions{
		Type:     r.URL.Query().Get("type"),
		Size:     intQuery(r, "size", 10),
		Offset:   intQuery(r, "offset", 0),
		Genre:    r.URL.Query().Get("genre"),
		FromYear: intQuery(r, "fromYear", 0),
		ToYear:   intQuery(r, "toYear", 0),
		UserID:   userFrom(r.Context()).ID,
		Sort:     sortKey,
		Desc:     desc,
	})
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeResource(w, http.StatusOK, albumListView{Albums: albumEntriesToView(albums)})
}

// listIndexView is a sorted list's length and, for a text sort, where each
// initial starts in it, in list order: a client jumps to a letter with it.
type listIndexView struct {
	Total    int           `json:"total"`
	Initials []initialView `json:"initials" validate:"required"`
}

// initialView is where the items starting with one character begin in the
// list: the character as sorted (lower-cased), and the first one's offset.
type initialView struct {
	Initial string `json:"initial"`
	Offset  int    `json:"offset"`
}

func toListIndexView(index persistence.ListIndex) listIndexView {
	out := listIndexView{Total: index.Total, Initials: make([]initialView, 0, len(index.Initials))}
	for _, i := range index.Initials {
		out.Initials = append(out.Initials, initialView{Initial: i.Initial, Offset: i.Offset})
	}
	return out
}

// handleAlbumIndex locates each initial in the album list, for jumping to a letter.
//
// @Summary      Album list index
// @Description  The length of the album list GET /albums returns for the same sort and order, and where each initial starts in it. Only the text sorts (name, artist) have initials: each first character, lower-cased as sorted, with the offset of the first album starting with it, in list order.
// @Tags         catalog
// @Security     BearerAuth
// @Produce      json
// @Param        sort   query  string  false  "Sort key"  Enums(name, artist, year, created, songCount, duration, playCount)
// @Param        order  query  string  false  "Sort order"  Enums(asc, desc)
// @Success      200  {object}  listIndexView
// @Failure      400  {object}  errorResponse
// @Failure      401  {object}  errorResponse
// @Router       /albums/index [get]
func (h *Handler) handleAlbumIndex(w http.ResponseWriter, r *http.Request) {
	sortKey, desc, ok := sortParams(w, r, persistence.AlbumSortColumns)
	if !ok {
		return
	}
	index, err := h.Services.Library.AlbumIndex(r.Context(), persistence.AlbumListOptions{Sort: sortKey, Desc: desc})
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeResource(w, http.StatusOK, toListIndexView(index))
}

// genreView is the REST representation of a genre with its catalog counts.
type genreView struct {
	Name       string `json:"name"`
	SongCount  int    `json:"songCount"`
	AlbumCount int    `json:"albumCount"`
}

// handleGetGenres returns the catalog's genres with their counts.
//
// @Summary      List genres
// @Description  Returns every genre with its song and album counts.
// @Tags         catalog
// @Security     BearerAuth
// @Produce      json
// @Success      200  {object}  genreListView
// @Failure      401  {object}  errorResponse
// @Router       /genres [get]
func (h *Handler) handleGetGenres(w http.ResponseWriter, r *http.Request) {
	genres, err := h.Genres.List(r.Context())
	if err != nil {
		writeInternal(w, err)
		return
	}
	out := make([]genreView, 0, len(genres))
	for _, g := range genres {
		out = append(out, genreView{Name: g.Name, SongCount: g.SongCount, AlbumCount: g.AlbumCount})
	}
	writeResource(w, http.StatusOK, genreListView{Genres: out})
}

// searchHitView is one entry in a search result: exactly one of Artist/Album/
// Song/Playlist/Radio is set, per Type.
type searchHitView struct {
	Type     string        `json:"type"` // artist|album|song|playlist|radio|spotifyPlaylist
	Artist   *artistView   `json:"artist,omitempty" validate:"optional"`
	Album    *albumView    `json:"album,omitempty" validate:"optional"`
	Song     *songView     `json:"song,omitempty" validate:"optional"`
	Playlist *playlistView `json:"playlist,omitempty" validate:"optional"`
	Radio    *stationView  `json:"radio,omitempty" validate:"optional"`
	// Spotify is a public Spotify playlist (type spotifyPlaylist): selecting it
	// opens it on demand (POST /spotify-playlists/{spotifyId}/open).
	Spotify *spotifyPlaylistView `json:"spotifyPlaylist,omitempty" validate:"optional"`
}

// spotifyPlaylistView is a public Spotify playlist found by global search.
type spotifyPlaylistView struct {
	ID    string `json:"id" example:"37i9dQZF1DZ06evO2CNgSk"`
	Name  string `json:"name" example:"This Is Daft Punk"`
	Owner string `json:"owner,omitempty" example:"Spotify" validate:"optional"`
	// CoverArt is a cover id served by GET /cover/{id} (fetched and cached
	// server-side), so clients never call Spotify directly.
	CoverArt string `json:"coverArt,omitempty" validate:"optional"`
}

// searchView is the result of a catalog search: every match — artists,
// albums, songs, public playlists and radio stations alike — in one list,
// ranked by relevance to the query rather than grouped by type.
type searchView struct {
	Results []searchHitView `json:"results" validate:"required"`
}

// maxSearchRadio caps the radio stations returned by a global search.
const maxSearchRadio = 10

// maxSearchSpotify caps the Spotify playlists returned by a global search.
const maxSearchSpotify = 5

// searchSpotify starts a Spotify playlist search in the background when the
// feature is on and the search covers playlists; the returned func waits for
// it. Failures are logged and yield no hits: Spotify must never break search.
func (h *Handler) searchSpotify(r *http.Request, q, searchType string) func() []spotifyweb.PlaylistSummary {
	if h.SpotifyPlaylists == nil || h.Settings == nil || !h.SpotifyPlaylists.Enabled() ||
		strings.TrimSpace(q) == "" || (searchType != "" && searchType != "playlist") {
		return func() []spotifyweb.PlaylistSummary { return nil }
	}
	done := make(chan []spotifyweb.PlaylistSummary, 1)
	go func() {
		ctx, cancel := context.WithTimeout(r.Context(), h.Settings.SearchTimeout())
		defer cancel()
		res, err := h.SpotifyPlaylists.Search(ctx, q, maxSearchSpotify)
		if err != nil {
			h.Logger.Warn("spotify playlist search failed", "error", err)
		}
		done <- res
	}()
	return func() []spotifyweb.PlaylistSummary { return <-done }
}

// Songs extracts just the song hits, in ranked order — a convenience for
// callers (mainly tests) that only want the flat song list.
func (v searchView) Songs() []songView {
	var out []songView
	for _, h := range v.Results {
		if h.Song != nil {
			out = append(out, *h.Song)
		}
	}
	return out
}

// searchCounts resolves the per-type fetch limits for handleSearch. A count of
// 0 makes LibraryService.Search skip that type entirely, which is how the
// optional `type` param scopes the search server-side to just one type
// instead of filtering an already-fetched mixed list.
func searchCounts(r *http.Request) (artistCount, albumCount, songCount, playlistCount int) {
	artistCount = intQuery(r, "artistCount", 20)
	albumCount = intQuery(r, "albumCount", 20)
	songCount = intQuery(r, "songCount", 20)
	playlistCount = 20
	switch r.URL.Query().Get("type") {
	case "artist":
		albumCount, songCount, playlistCount = 0, 0, 0
	case "album":
		artistCount, songCount, playlistCount = 0, 0, 0
	case "song":
		artistCount, albumCount, playlistCount = 0, 0, 0
	case "playlist":
		artistCount, albumCount, songCount = 0, 0, 0
	case "radio":
		artistCount, albumCount, songCount, playlistCount = 0, 0, 0, 0
	}
	return
}

// handleSearch searches the catalog and public playlists (merging
// remote-provider results), ranked together by relevance to the query.
//
// @Summary      Search the catalog
// @Description  Searches artists, albums, songs, public playlists and radio stations (merging remote-provider results when enabled, plus public Spotify playlists when the built-in spotify-playlist provider is enabled), returned as one list ranked by relevance to the query. `type` scopes the search server-side to just that result type. `source=local` leaves the remote providers and Spotify out, so clients can show the library right away while the full search runs.
// @Tags         catalog
// @Security     BearerAuth
// @Produce      json
// @Param        q            query  string  true   "Search query"
// @Param        type         query  string  false  "Scope to one result type: artist, album, song, playlist or radio (default: all)"
// @Param        source       query  string  false  "Set to local to search only this server (default: all sources)"
// @Param        artistCount  query  int     false  "Max artists"  default(20)
// @Param        albumCount   query  int     false  "Max albums"   default(20)
// @Param        songCount    query  int     false  "Max songs"    default(20)
// @Success      200  {object}  searchView
// @Failure      401  {object}  errorResponse
// @Router       /search [get]
func (h *Handler) handleSearch(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query().Get("q")
	searchType := r.URL.Query().Get("type")
	artistCount, albumCount, songCount, playlistCount := searchCounts(r)
	search := h.Services.Library.Search
	spotifyHits := func() []spotifyweb.PlaylistSummary { return nil }
	if r.URL.Query().Get("source") == "local" {
		search = h.Services.Library.SearchLocal
	} else {
		spotifyHits = h.searchSpotify(r, q, searchType)
	}
	res, err := search(r.Context(), userFrom(r.Context()).ID, q, artistCount, albumCount, songCount, playlistCount)
	if err != nil {
		writeServiceError(w, err)
		return
	}

	// name is kept alongside each hit purely to rank the merged list; it's not
	// part of the response (the view already carries the display name).
	type rankedHit struct {
		name string
		view searchHitView
	}
	hits := make([]rankedHit, 0, len(res.Artists)+len(res.Albums)+len(res.Tracks)+len(res.Playlists))
	for _, a := range res.Artists {
		v := toArtistView(a, nil, nil)
		hits = append(hits, rankedHit{a.Name, searchHitView{Type: "artist", Artist: &v}})
	}
	for _, a := range res.Albums {
		v := toAlbumView(a, annPtr(res.AlbumAnnotations, a.ID), nil)
		hits = append(hits, rankedHit{a.Name, searchHitView{Type: "album", Album: &v}})
	}
	for _, t := range res.Tracks {
		v := toSongViewAnnotated(t, annPtr(res.TrackAnnotations, t.ID))
		hits = append(hits, rankedHit{t.Title, searchHitView{Type: "song", Song: &v}})
	}
	for _, p := range res.Playlists {
		v := toPlaylistView(p, nil)
		hits = append(hits, rankedHit{p.Name, searchHitView{Type: "playlist", Playlist: &v}})
	}
	if q != "" && (searchType == "" || searchType == "radio") && h.radioEnabled() && h.Radio != nil {
		if stations, err := h.Radio.ListForUser(r.Context(), userFrom(r.Context()).ID); err == nil {
			sort.SliceStable(stations, func(i, j int) bool {
				return matching.Relevance(q, stations[i].Name) < matching.Relevance(q, stations[j].Name)
			})
			matched := 0
			for _, s := range stations {
				if matched >= maxSearchRadio || matching.Relevance(q, s.Name) >= 3 {
					break
				}
				v := toStationView(s)
				hits = append(hits, rankedHit{s.Name, searchHitView{Type: "radio", Radio: &v}})
				matched++
			}
		}
	}

	for _, p := range spotifyHits() {
		v := spotifyPlaylistView{ID: p.ID, Name: p.Name, Owner: p.Owner, CoverArt: models.RemoteCoverID(p.ImageURL)}
		hits = append(hits, rankedHit{p.Name, searchHitView{Type: "spotifyPlaylist", Spotify: &v}})
	}

	sort.SliceStable(hits, func(i, j int) bool {
		return matching.Relevance(q, hits[i].name) < matching.Relevance(q, hits[j].name)
	})

	out := searchView{Results: make([]searchHitView, len(hits))}
	for i, hit := range hits {
		out.Results[i] = hit.view
	}
	writeResource(w, http.StatusOK, out)
}

// favoritesView is the caller's starred catalog.
type favoritesView struct {
	Artists []artistView `json:"artists" validate:"required"`
	Albums  []albumView  `json:"albums" validate:"required"`
	Songs   []songView   `json:"songs" validate:"required"`
}

// handleFavorites returns the items the caller has starred.
//
// @Summary  List favorites
// @Description  Returns the artists, albums and songs the caller has starred.
// @Tags     catalog
// @Security BearerAuth
// @Produce  json
// @Success  200  {object}  favoritesView
// @Failure  401  {object}  errorResponse
// @Router   /me/favorites [get]
func (h *Handler) handleFavorites(w http.ResponseWriter, r *http.Request) {
	st := h.Services.Library.Starred(r.Context(), userFrom(r.Context()).ID)
	out := favoritesView{
		Artists: make([]artistView, 0, len(st.Artists)),
		Albums:  make([]albumView, 0, len(st.Albums)),
		Songs:   make([]songView, 0, len(st.Songs)),
	}
	for _, a := range st.Artists {
		out.Artists = append(out.Artists, toArtistView(a, nil, nil))
	}
	for _, a := range st.Albums {
		out.Albums = append(out.Albums, toAlbumView(a, nil, nil))
	}
	for _, t := range st.Songs {
		out.Songs = append(out.Songs, toSongView(t))
	}
	writeResource(w, http.StatusOK, out)
}

// handleSongsByGenre returns a page of songs: those tagged with a genre, or,
// without one, the whole library sorted and filtered.
//
// @Summary  List songs
// @Description  Returns songs tagged with the given genre (paged). Without a genre, returns the whole local library, sorted by `sort` (title, artist, album, duration, year, genre, track, created, playCount; default newest first) and filtered by `query`.
// @Tags     catalog
// @Security BearerAuth
// @Produce  json
// @Param    genre   query  string  false  "Genre name"
// @Param    query   query  string  false  "Case-insensitive search over title/artist/album (without genre)"
// @Param    sort    query  string  false  "Sort key (without genre)"  Enums(title, artist, album, duration, year, genre, track, created, playCount)
// @Param    order   query  string  false  "Sort order (without genre)"  Enums(asc, desc)
// @Param    count   query  int     false  "Page size"  default(200)
// @Param    offset  query  int     false  "Offset"
// @Success  200  {object}  songListView
// @Failure  400  {object}  errorResponse
// @Failure  401  {object}  errorResponse
// @Router   /songs [get]
func (h *Handler) handleSongsByGenre(w http.ResponseWriter, r *http.Request) {
	genre := r.URL.Query().Get("genre")
	if genre == "" {
		h.handleAllSongs(w, r)
		return
	}
	tracks, err := h.Services.Library.SongsByGenre(r.Context(), userFrom(r.Context()).ID, genre, intQuery(r, "count", 200), intQuery(r, "offset", 0))
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeResource(w, http.StatusOK, songList(trackEntriesToSongViews(tracks)))
}

func (h *Handler) handleAllSongs(w http.ResponseWriter, r *http.Request) {
	sortKey, desc, ok := sortParams(w, r, persistence.TrackSortColumns)
	if !ok {
		return
	}
	tracks, err := h.Services.Library.AllSongs(r.Context(), persistence.TrackListOptions{
		Query:  strings.TrimSpace(r.URL.Query().Get("query")),
		Size:   min(intQuery(r, "count", 200), 500),
		Offset: intQuery(r, "offset", 0),
		Sort:   sortKey,
		Desc:   desc,
		UserID: userFrom(r.Context()).ID,
	})
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeResource(w, http.StatusOK, songList(trackEntriesToSongViews(tracks)))
}

// handleSongIndex locates each initial in the whole library's song list, for jumping to a letter.
//
// @Summary      Song list index
// @Description  The length of the song list GET /songs returns without a genre, for the same sort, order and query, and where each initial starts in it. Only the text sorts (title, artist, album, genre) have initials: each first character, lower-cased as sorted, with the offset of the first song starting with it, in list order.
// @Tags         catalog
// @Security     BearerAuth
// @Produce      json
// @Param        query  query  string  false  "Case-insensitive search over title/artist/album"
// @Param        sort   query  string  false  "Sort key"  Enums(title, artist, album, duration, year, genre, track, created, playCount)
// @Param        order  query  string  false  "Sort order"  Enums(asc, desc)
// @Success      200  {object}  listIndexView
// @Failure      400  {object}  errorResponse
// @Failure      401  {object}  errorResponse
// @Router       /songs/index [get]
func (h *Handler) handleSongIndex(w http.ResponseWriter, r *http.Request) {
	sortKey, desc, ok := sortParams(w, r, persistence.TrackSortColumns)
	if !ok {
		return
	}
	index, err := h.Services.Library.SongIndex(r.Context(), persistence.TrackListOptions{
		Query: strings.TrimSpace(r.URL.Query().Get("query")),
		Sort:  sortKey,
		Desc:  desc,
	})
	if err != nil {
		writeServiceError(w, err)
		return
	}
	writeResource(w, http.StatusOK, toListIndexView(index))
}

// sortParams reads ?sort= and ?order=, answering 400 for a key outside the
// whitelist or an order other than asc/desc.
func sortParams(w http.ResponseWriter, r *http.Request, allowed map[string]string) (string, bool, bool) {
	sortKey, order := r.URL.Query().Get("sort"), r.URL.Query().Get("order")
	var errs []fieldError
	if _, ok := allowed[sortKey]; sortKey != "" && !ok {
		errs = append(errs, fieldError{Field: "sort", Message: "unknown sort key"})
	}
	if order != "" && order != "asc" && order != "desc" {
		errs = append(errs, fieldError{Field: "order", Message: "order must be asc or desc"})
	}
	if len(errs) > 0 {
		writeValidation(w, errs)
		return "", false, false
	}
	return sortKey, order == "desc", true
}

// handleOpenSpotifyPlaylist opens a public Spotify playlist found by search as
// an on-demand, read-only playlist (nothing is imported).
//
// @Summary      Open a Spotify playlist
// @Description  Returns the local on-demand mirror of a public Spotify playlist (fetched from Spotify when missing or older than a week). Its tracks resolve lazily at play time like any federated playlist; subscribe to it to keep it in the library, refreshed weekly. 404 when the built-in spotify-playlist provider is disabled.
// @Tags         playlists
// @Security     BearerAuth
// @Produce      json
// @Param        spotifyId  path  string  true  "Spotify playlist id"
// @Success      200  {object}  playlistView
// @Failure      401  {object}  errorResponse
// @Failure      404  {object}  errorResponse
// @Failure      502  {object}  errorResponse
// @Router       /spotify-playlists/{spotifyId}/open [post]
func (h *Handler) handleOpenSpotifyPlaylist(w http.ResponseWriter, r *http.Request) {
	if h.SpotifyPlaylists == nil || !h.SpotifyPlaylists.Enabled() {
		writeError(w, http.StatusNotFound, "not_found", "spotify playlists are disabled")
		return
	}
	p, err := h.SpotifyPlaylists.Open(r.Context(), pathParam(r, "spotifyId"))
	if err != nil {
		h.Logger.Warn("spotify playlist open failed", "error", err)
		writeError(w, http.StatusBadGateway, "spotify_unavailable", "could not load this Spotify playlist")
		return
	}
	writeResource(w, http.StatusOK, toPlaylistView(p, nil))
}
