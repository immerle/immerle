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
// @Success      200  {object}  trackListView
// @Failure      401  {object}  errorResponse
// @Failure      403  {object}  errorResponse
// @Failure      500  {object}  errorResponse
// @Router       /admin/tracks [get]
func (h *Handler) handleAdminTracks(w http.ResponseWriter, r *http.Request) {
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
	album, err := h.Catalog.GetAlbum(ctx, t.AlbumID)
	if err != nil {
		writeInternal(w, err)
		return
	}
	prev := scanner.TagEdit{
		Title: t.Title, Artist: t.ArtistName, Album: t.AlbumName, AlbumArtist: album.ArtistName,
		Genre: t.Genre, Year: t.Year, TrackNo: t.TrackNo, DiscNo: t.DiscNo,
	}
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
			writeError(w, http.StatusBadRequest, "validation", msg)
			return
		}
	}
	if next.Title == "" || next.Artist == "" || next.Album == "" {
		writeError(w, http.StatusBadRequest, "validation", "title, artist and album are required")
		return
	}
	if next.AlbumArtist == "" {
		next.AlbumArtist = next.Artist
	}

	// File first: if it can't be written, the edit still lands in the catalog
	// and the response says why (tagsReadOnlyReason) instead of failing.
	writeErr, written := "", false
	if ok, _ := scanner.TagsWritable(trackFilePath(t)); ok {
		if err := scanner.WriteTags(t.Path, prev, next); err != nil {
			h.Logger.Warn("tag write failed", "track", id, "path", t.Path, "error", err)
			writeErr = scanner.TagsWriteFailed
		} else {
			written = true
		}
	}

	artistID, albumID, err := h.Catalog.ResolveTrackLinks(ctx, persistence.TrackLinks{
		Artist: next.Artist, AlbumArtist: next.AlbumArtist, Album: next.Album,
		Genre: next.Genre, Year: next.Year, Compilation: album.IsCompilation,
	}, start)
	if err != nil {
		writeInternal(w, err)
		return
	}
	if err := h.Catalog.UpdateTrackMetadata(ctx, id, next.Title, next.Genre, next.Year, next.TrackNo, next.DiscNo, artistID, albumID); err != nil {
		writeInternal(w, err)
		return
	}
	if albumID != t.AlbumID {
		if _, _, err := h.Catalog.PruneEmptyAlbums(ctx, start); err != nil {
			h.Logger.Warn("prune empty albums", "error", err)
		}
	}
	updated, err := h.Catalog.GetTrack(ctx, id)
	if err != nil {
		writeInternal(w, err)
		return
	}
	h.Logger.Info("track metadata edited", "track", id, "fileWritten", written, "by", userFrom(ctx).Username)
	writeResource(w, http.StatusOK, h.toAdminTrackView(ctx, updated, nil, writeErr))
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
