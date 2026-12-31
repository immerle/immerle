package immerle

import (
	"context"
	"errors"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/persistence"
	"github.com/immerle/immerle/internal/services/scanner"
)

// This file holds the admin library-management endpoints (browse/edit/delete any
// track). It reuses the song shape (toSongView) and cover helpers (saveCustomCover,
// readCoverUpload) shared with the user-facing "local" uploads in uploads.go.

// handleAdminTracks lists downloaded tracks (paginated, searchable).
//
// @Summary      List library tracks
// @Description  Admin only. Lists downloaded (local) tracks, newest first, with optional search and pagination.
// @Tags         admin
// @Security     BearerAuth
// @Produce      json
// @Param        query   query  string  false  "Case-insensitive search over title/artist/album"
// @Param        limit   query  int     false  "Page size (default 50, max 200)"
// @Param        offset  query  int     false  "Offset for pagination"
// @Param        ids     query  string  false  "Comma-separated track ids (max 200): returns just those tracks (unknown ids are skipped), ignoring query and pagination"
// @Success      200  {object}  trackListView
// @Failure      400  {object}  errorResponse
// @Failure      401  {object}  errorResponse
// @Failure      403  {object}  errorResponse
// @Failure      500  {object}  errorResponse
// @Router       /admin/tracks [get]
func (h *Handler) handleAdminTracks(w http.ResponseWriter, r *http.Request) {
	if raw := r.URL.Query().Get("ids"); raw != "" {
		h.adminTracksByID(w, r, strings.Split(raw, ","))
		return
	}
	query := strings.TrimSpace(r.URL.Query().Get("query"))
	limit := atoiDefault(r.URL.Query().Get("limit"), 50)
	if limit > 200 {
		limit = 200
	}
	offset := atoiDefault(r.URL.Query().Get("offset"), 0)

	tracks, err := h.Catalog.ListAllTracks(r.Context(), persistence.TrackListOptions{Query: query, Size: limit, Offset: offset})
	if err != nil {
		writeInternal(w, err)
		return
	}
	total, err := h.Catalog.CountTracks(r.Context(), query)
	if err != nil {
		writeInternal(w, err)
		return
	}
	albumArtists := map[string]string{}
	views := make([]adminTrackView, 0, len(tracks))
	for _, t := range tracks {
		views = append(views, h.toAdminTrackView(r.Context(), t, albumArtists, ""))
	}
	writeResource(w, http.StatusOK, trackListView{Tracks: views, Total: total, Limit: limit, Offset: offset})
}

// maxTrackLookup caps GET /admin/tracks?ids=, which the editors use to load
// what they edit (albumArtist, discNo, writability).
const maxTrackLookup = 200

func (h *Handler) adminTracksByID(w http.ResponseWriter, r *http.Request, ids []string) {
	if len(ids) > maxTrackLookup {
		writeError(w, http.StatusBadRequest, "validation", "at most "+strconv.Itoa(maxTrackLookup)+" ids")
		return
	}
	albumArtists := map[string]string{}
	views := make([]adminTrackView, 0, len(ids))
	for _, id := range ids {
		t, err := h.Catalog.GetTrack(r.Context(), strings.TrimSpace(id))
		if errors.Is(err, persistence.ErrNotFound) {
			continue
		}
		if err != nil {
			writeInternal(w, err)
			return
		}
		views = append(views, h.toAdminTrackView(r.Context(), t, albumArtists, ""))
	}
	writeResource(w, http.StatusOK, trackListView{Tracks: views, Total: len(views), Limit: len(views)})
}

// adminTrackView is a song plus what the admin tag editor needs: the album
// artist and disc number, and whether edits can be written into the file. When
// tagsWritable is false, edits are saved in Immerle only, and a rescan of a
// still-present file restores its on-disk tags.
type adminTrackView struct {
	songView
	AlbumArtist  string `json:"albumArtist"`
	DiscNo       int    `json:"discNo,omitempty" validate:"optional"`
	TagsWritable bool   `json:"tagsWritable"`
	// TagsReadOnlyReason says why tagsWritable is false: remote,
	// unsupported_format, read_only, missing or write_failed.
	TagsReadOnlyReason string `json:"tagsReadOnlyReason,omitempty" validate:"optional"`
}

// toAdminTrackView builds the admin view of t. albumArtists caches album id →
// album artist name across a page (nil for a single track). writeErr, when
// set, overrides the writability check with the reason a write just failed.
func (h *Handler) toAdminTrackView(ctx context.Context, t models.Track, albumArtists map[string]string, writeErr string) adminTrackView {
	v := adminTrackView{songView: toSongView(t), DiscNo: t.DiscNo}
	if name, ok := albumArtists[t.AlbumID]; ok {
		v.AlbumArtist = name
	} else if al, err := h.Catalog.GetAlbum(ctx, t.AlbumID); err == nil {
		v.AlbumArtist = al.ArtistName
		if albumArtists != nil {
			albumArtists[t.AlbumID] = al.ArtistName
		}
	}
	v.TagsWritable, v.TagsReadOnlyReason = scanner.TagsWritable(trackFilePath(t))
	if writeErr != "" {
		v.TagsWritable, v.TagsReadOnlyReason = false, writeErr
	}
	return v
}

// trackListView is a page of the admin track listing.
type trackListView struct {
	Tracks []adminTrackView `json:"tracks" validate:"required"`
	Total  int              `json:"total"`
	Limit  int              `json:"limit"`
	Offset int              `json:"offset"`
}

// trackUpdateRequest is the body for PATCH /admin/tracks/{id}. All fields are
// optional; omitted fields keep their current value.
type trackUpdateRequest struct {
	Title       *string `json:"title,omitempty" validate:"optional" maxLength:"512"`
	Artist      *string `json:"artist,omitempty" validate:"optional" maxLength:"512"`
	Album       *string `json:"album,omitempty" validate:"optional" maxLength:"512"`
	AlbumArtist *string `json:"albumArtist,omitempty" validate:"optional" maxLength:"512"`
	Genre       *string `json:"genre,omitempty" validate:"optional" maxLength:"512"`
	Year        *int    `json:"year,omitempty" validate:"optional" minimum:"0" maximum:"9999"`
	TrackNo     *int    `json:"trackNo,omitempty" validate:"optional" minimum:"0" maximum:"9999"`
	DiscNo      *int    `json:"discNo,omitempty" validate:"optional" minimum:"0" maximum:"999"`
}

// maxTagLen caps an edited text tag, in characters.
const maxTagLen = 512

// mergeText applies an optional text edit over cur: trimmed, length-capped and
// free of control characters (TagLib's value separators among them).
func mergeText(cur string, edit *string, field string) (string, string) {
	if edit == nil {
		return cur, ""
	}
	v := strings.TrimSpace(*edit)
	if utf8.RuneCountInString(v) > maxTagLen {
		return "", field + " is too long"
	}
	if strings.IndexFunc(v, unicode.IsControl) >= 0 {
		return "", field + " must not contain control characters"
	}
	return v, ""
}

// mergeInt applies an optional number edit over cur, within [0, max].
func mergeInt(cur int, edit *int, max int, field string) (int, string) {
	if edit == nil {
		return cur, ""
	}
	if *edit < 0 || *edit > max {
		return 0, field + " must be between 0 and " + strconv.Itoa(max)
	}
	return *edit, ""
}

// handleAdminTrackUpdate edits a track's tags, writing them into the audio file
// when it can.
//
// @Summary      Edit track metadata
// @Description  Admin only. Edits a track's title, artist, album, album artist, genre, year and track/disc number. The tags are written into the audio file when it is writable; otherwise (tagsWritable=false, see tagsReadOnlyReason) they are saved in Immerle only and a rescan restores the file's tags. A changed artist or album re-links the track as a rescan would.
// @Tags         admin
// @Security     BearerAuth
// @Accept       json
// @Produce      json
// @Param        id    path  string              true  "Track id"
// @Param        body  body  trackUpdateRequest  true  "Fields to update (all optional)"
// @Success      200  {object}  adminTrackView
// @Failure      400  {object}  errorResponse
// @Failure      401  {object}  errorResponse
// @Failure      403  {object}  errorResponse
// @Failure      404  {object}  errorResponse
// @Failure      500  {object}  errorResponse
// @Router       /admin/tracks/{id} [patch]
func (h *Handler) handleAdminTrackUpdate(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	start := time.Now()
	id := pathParam(r, "id")
	var req trackUpdateRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	t, err := h.Catalog.GetTrack(ctx, id)
	if err != nil {
		writeLookupError(w, err, "track not found")
		return
	}
	cur, err := h.loadTagEdit(ctx, t)
	if err != nil {
		writeInternal(w, err)
		return
	}
	next, msg := mergeEdit(cur.tags, req)
	if msg != "" {
		writeError(w, http.StatusBadRequest, "validation", msg)
		return
	}
	// Once the file is written, the catalog must follow, even if the client left.
	ctx = context.WithoutCancel(ctx)
	res, err := h.applyTagEdit(ctx, cur, next, start)
	if err != nil {
		writeInternal(w, err)
		return
	}
	if res.albumChanged {
		h.pruneAfterEdit(ctx, start)
	}
	written, writeErr := res.written, res.writeErr
	updated, err := h.Catalog.GetTrack(ctx, id)
	if err != nil {
		writeInternal(w, err)
		return
	}
	h.Logger.Info("track metadata edited", "track", id, "fileWritten", written, "by", userFrom(ctx).Username)
	writeResource(w, http.StatusOK, h.toAdminTrackView(ctx, updated, nil, writeErr))
}

// trackTags is a track with its current tags, as the editors start from them.
type trackTags struct {
	track       models.Track
	compilation bool
	tags        scanner.TagEdit
}

func (h *Handler) loadTagEdit(ctx context.Context, t models.Track) (trackTags, error) {
	album, err := h.Catalog.GetAlbum(ctx, t.AlbumID)
	if err != nil {
		return trackTags{}, err
	}
	return trackTags{track: t, compilation: album.IsCompilation, tags: scanner.TagEdit{
		Title: t.Title, Artist: t.ArtistName, Album: t.AlbumName, AlbumArtist: album.ArtistName,
		Genre: t.Genre, Year: t.Year, TrackNo: t.TrackNo, DiscNo: t.DiscNo,
	}}, nil
}

// mergeEdit applies req over prev, validated: the error message is for a 400.
func mergeEdit(prev scanner.TagEdit, req trackUpdateRequest) (scanner.TagEdit, string) {
	next := prev
	var bad [8]string
	next.Title, bad[0] = mergeText(prev.Title, req.Title, "title")
	next.Artist, bad[1] = mergeText(prev.Artist, req.Artist, "artist")
	next.Album, bad[2] = mergeText(prev.Album, req.Album, "album")
	next.AlbumArtist, bad[3] = mergeText(prev.AlbumArtist, req.AlbumArtist, "albumArtist")
	next.Genre, bad[4] = mergeText(prev.Genre, req.Genre, "genre")
	next.Year, bad[5] = mergeInt(prev.Year, req.Year, 9999, "year")
	next.TrackNo, bad[6] = mergeInt(prev.TrackNo, req.TrackNo, 9999, "trackNo")
	next.DiscNo, bad[7] = mergeInt(prev.DiscNo, req.DiscNo, 999, "discNo")
	for _, msg := range bad {
		if msg != "" {
			return next, msg
		}
	}
	if next.Title == "" || next.Artist == "" || next.Album == "" {
		return next, "title, artist and album are required"
	}
	if next.AlbumArtist == "" {
		next.AlbumArtist = next.Artist
	}
	return next, ""
}

type tagEditResult struct {
	written      bool
	writeErr     string // why the file was left alone, "" when written or unwritable
	albumChanged bool
}

// applyTagEdit writes next into the file when it can, then re-links the track
// in the catalog. Callers prune emptied albums/artists (once, for a bulk edit).
func (h *Handler) applyTagEdit(ctx context.Context, cur trackTags, next scanner.TagEdit, now time.Time) (tagEditResult, error) {
	t, res := cur.track, tagEditResult{}
	// File first: if it can't be written, the edit still lands in the catalog
	// and the response says why (tagsReadOnlyReason) instead of failing.
	if ok, _ := scanner.TagsWritable(trackFilePath(t)); ok {
		if err := scanner.WriteTags(t.Path, cur.tags, next); err != nil {
			h.Logger.Warn("tag write failed", "track", t.ID, "path", t.Path, "error", err)
			res.writeErr = scanner.TagsWriteFailed
		} else {
			res.written = true
		}
	}
	artistID, albumID, err := h.Catalog.ResolveTrackLinks(ctx, persistence.TrackLinks{
		Artist: next.Artist, AlbumArtist: next.AlbumArtist, Album: next.Album,
		Genre: next.Genre, Year: next.Year, Compilation: cur.compilation,
	}, now)
	if err != nil {
		return res, err
	}
	if err := h.Catalog.UpdateTrackMetadata(ctx, t.ID, next.Title, next.Genre, next.Year, next.TrackNo, next.DiscNo, artistID, albumID); err != nil {
		return res, err
	}
	res.albumChanged = albumID != t.AlbumID
	return res, nil
}

func (h *Handler) pruneAfterEdit(ctx context.Context, before time.Time) {
	if _, _, err := h.Catalog.PruneEmptyAlbums(ctx, before); err != nil {
		h.Logger.Warn("prune empty albums", "error", err)
	}
}

// trackBulkUpdateRequest is the body for PATCH /admin/tracks. Only the fields
// present in set are changed, on every listed track; title and track number
// are per track, so they are not offered here.
type trackBulkUpdateRequest struct {
	IDs []string     `json:"ids" validate:"required" minItems:"1" maxItems:"1000"`
	Set trackBulkSet `json:"set"`
}

type trackBulkSet struct {
	Artist      *string `json:"artist,omitempty" validate:"optional" maxLength:"512"`
	Album       *string `json:"album,omitempty" validate:"optional" maxLength:"512"`
	AlbumArtist *string `json:"albumArtist,omitempty" validate:"optional" maxLength:"512"`
	Genre       *string `json:"genre,omitempty" validate:"optional" maxLength:"512"`
	Year        *int    `json:"year,omitempty" validate:"optional" minimum:"0" maximum:"9999"`
	DiscNo      *int    `json:"discNo,omitempty" validate:"optional" minimum:"0" maximum:"999"`
}

// trackBulkResult is what happened to one track of a bulk edit.
type trackBulkResult struct {
	ID          string `json:"id"`
	FileWritten bool   `json:"fileWritten"`
	// TagsReadOnlyReason says why the file was left alone (see adminTrackView).
	TagsReadOnlyReason string `json:"tagsReadOnlyReason,omitempty" validate:"optional"`
	// Error is not_found or internal: the track was not edited at all.
	Error string `json:"error,omitempty" validate:"optional"`
}

type trackBulkUpdateView struct {
	Results      []trackBulkResult `json:"results" validate:"required"`
	Updated      int               `json:"updated"`
	FilesWritten int               `json:"filesWritten"`
	Failed       int               `json:"failed"`
}

// maxBulkTracks caps one bulk edit.
const maxBulkTracks = 1000

// handleAdminTracksBulkUpdate applies the same tag edit to many tracks.
//
// @Summary      Edit many tracks' metadata
// @Description  Admin only. Sets the given fields (artist, album, album artist, genre, year, disc number) on every listed track, like editing a multi-selection in iTunes: fields left out of set are not touched. Each track goes through the single-track edit (tags written into the file when writable, catalog re-linked), so the tracks given the same album and album artist land on one album. Every edit is validated before any is applied. Returns a result per track and totals.
// @Tags         admin
// @Security     BearerAuth
// @Accept       json
// @Produce      json
// @Param        body  body  trackBulkUpdateRequest  true  "Tracks and the fields to set on all of them"
// @Success      200  {object}  trackBulkUpdateView
// @Failure      400  {object}  errorResponse
// @Failure      401  {object}  errorResponse
// @Failure      403  {object}  errorResponse
// @Failure      500  {object}  errorResponse
// @Router       /admin/tracks [patch]
func (h *Handler) handleAdminTracksBulkUpdate(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	start := time.Now()
	var req trackBulkUpdateRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if len(req.IDs) == 0 || len(req.IDs) > maxBulkTracks {
		writeError(w, http.StatusBadRequest, "validation", "ids must list 1 to "+strconv.Itoa(maxBulkTracks)+" tracks")
		return
	}
	s := req.Set
	if s.Artist == nil && s.Album == nil && s.AlbumArtist == nil && s.Genre == nil && s.Year == nil && s.DiscNo == nil {
		writeError(w, http.StatusBadRequest, "validation", "set has nothing to change")
		return
	}
	edit := trackUpdateRequest{Artist: s.Artist, Album: s.Album, AlbumArtist: s.AlbumArtist, Genre: s.Genre, Year: s.Year, DiscNo: s.DiscNo}

	// Load and validate everything first, so a bad value changes nothing.
	view := trackBulkUpdateView{Results: make([]trackBulkResult, 0, len(req.IDs))}
	type job struct {
		at   int // index in view.Results
		cur  trackTags
		next scanner.TagEdit
	}
	jobs := make([]job, 0, len(req.IDs))
	seen := make(map[string]bool, len(req.IDs))
	for _, id := range req.IDs {
		if seen[id] {
			continue
		}
		seen[id] = true
		view.Results = append(view.Results, trackBulkResult{ID: id})
		t, err := h.Catalog.GetTrack(ctx, id)
		if errors.Is(err, persistence.ErrNotFound) {
			view.Results[len(view.Results)-1].Error = "not_found"
			continue
		}
		if err != nil {
			writeInternal(w, err)
			return
		}
		cur, err := h.loadTagEdit(ctx, t)
		if err != nil {
			writeInternal(w, err)
			return
		}
		next, msg := mergeEdit(cur.tags, edit)
		if msg != "" {
			writeError(w, http.StatusBadRequest, "validation", msg)
			return
		}
		jobs = append(jobs, job{len(view.Results) - 1, cur, next})
	}

	// shortcut: one track at a time, each in its own statements; a single
	// transaction would be faster on thousands of tracks.
	// A client that leaves (or times out) midway must not stop it: files would be
	// rewritten without the catalog following.
	ctx = context.WithoutCancel(ctx)
	albumChanged := false
	for _, j := range jobs {
		res, err := h.applyTagEdit(ctx, j.cur, j.next, start)
		out := &view.Results[j.at]
		if err != nil {
			h.Logger.Warn("bulk track edit failed", "track", out.ID, "error", err)
			out.Error = "internal"
			continue
		}
		albumChanged = albumChanged || res.albumChanged
		out.FileWritten = res.written
		if !res.written {
			out.TagsReadOnlyReason = res.writeErr
			if out.TagsReadOnlyReason == "" {
				_, out.TagsReadOnlyReason = scanner.TagsWritable(trackFilePath(j.cur.track))
			}
		}
	}
	if albumChanged {
		h.pruneAfterEdit(ctx, start)
	}
	for _, res := range view.Results {
		switch {
		case res.Error != "":
			view.Failed++
		case res.FileWritten:
			view.Updated++
			view.FilesWritten++
		default:
			view.Updated++
		}
	}
	h.Logger.Info("tracks metadata bulk edited", "updated", view.Updated, "filesWritten", view.FilesWritten, "failed", view.Failed, "by", userFrom(ctx).Username)
	writeResource(w, http.StatusOK, view)
}

// trackFilePath is the local file holding t, "" for a not-downloaded track.
func trackFilePath(t models.Track) string {
	if t.Remote {
		return ""
	}
	return t.Path
}

// handleAdminTrackCover replaces any track's cover art from an uploaded image.
//
// @Summary      Upload track cover
// @Description  Admin only. Replaces a single track's cover art with an uploaded image (multipart form field "file"), also embedding it in the audio file when that is writable (see tagsWritable).
// @Tags         admin
// @Security     BearerAuth
// @Accept       multipart/form-data
// @Produce      json
// @Param        id    path  string  true  "Track id"
// @Param        file  formData  file  true  "Cover image (jpeg/png/gif/webp)"
// @Success      200  {object}  adminTrackView
// @Failure      400  {object}  errorResponse
// @Failure      401  {object}  errorResponse
// @Failure      403  {object}  errorResponse
// @Failure      404  {object}  errorResponse
// @Failure      415  {object}  errorResponse
// @Failure      500  {object}  errorResponse
// @Router       /admin/tracks/{id}/cover [put]
func (h *Handler) handleAdminTrackCover(w http.ResponseWriter, r *http.Request) {
	t, err := h.Catalog.GetTrack(r.Context(), pathParam(r, "id"))
	if err != nil {
		writeLookupError(w, err, "track not found")
		return
	}
	data, ok := readCoverUpload(w, r)
	if !ok {
		return
	}
	// Embedded too when the file allows, so the cover survives a rescan and
	// travels with the file; the catalog copy below shows it right away.
	writeErr := ""
	if ok, _ := scanner.TagsWritable(trackFilePath(t)); ok {
		if err := scanner.WriteCover(t.Path, data); err != nil {
			h.Logger.Warn("cover embed failed", "track", t.ID, "path", t.Path, "error", err)
			writeErr = scanner.TagsWriteFailed
		}
	}
	updated, err := h.saveCustomCover(r.Context(), t, data)
	if err != nil {
		writeInternal(w, err)
		return
	}
	h.Logger.Info("track cover replaced", "track", t.ID, "by", userFrom(r.Context()).Username)
	writeResource(w, http.StatusOK, h.toAdminTrackView(r.Context(), updated, nil, writeErr))
}

// handleAdminTrackDelete deletes a track: the audio file, the DB row (and the
// rows referencing it), and any custom cover.
//
// @Summary      Delete a track
// @Description  Admin only. Removes the audio file and the track and all rows referencing it (annotations, shares, activity, downloads, playlist entries, scrobbles).
// @Tags         admin
// @Security     BearerAuth
// @Param        id  path  string  true  "Track id"
// @Success      204  "No Content"
// @Failure      401  {object}  errorResponse
// @Failure      403  {object}  errorResponse
// @Failure      404  {object}  errorResponse
// @Failure      500  {object}  errorResponse
// @Router       /admin/tracks/{id} [delete]
func (h *Handler) handleAdminTrackDelete(w http.ResponseWriter, r *http.Request) {
	id := pathParam(r, "id")
	t, err := h.Catalog.GetTrack(r.Context(), id)
	if errors.Is(err, persistence.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not_found", "track not found")
		return
	}
	if err != nil {
		writeInternal(w, err)
		return
	}
	// Cascade clears rows that have no ON DELETE CASCADE FK to tracks
	// (annotations, shares, activity_events, download_jobs).
	if err := h.Catalog.DeleteTrackCascade(r.Context(), id); err != nil {
		writeInternal(w, err)
		return
	}
	if t.Path != "" {
		_ = os.Remove(t.Path)
	}
	if t.CoverArt != "" && t.CoverArt != t.AlbumID {
		_ = os.Remove(coverPath(h.CoversDir, t.CoverArt))
	}
	h.Logger.Info("track deleted", "track", id, "by", userFrom(r.Context()).Username)
	writeResource(w, http.StatusNoContent, nil)
}

// atoiDefault parses s as an int, returning def on empty/invalid input.
func atoiDefault(s string, def int) int {
	if s == "" {
		return def
	}
	n, err := strconv.Atoi(s)
	if err != nil || n < 0 {
		return def
	}
	return n
}
