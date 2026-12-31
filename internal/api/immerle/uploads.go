package immerle

import (
	"context"
	"crypto/md5" //nolint:gosec // matches the scanner's file hash, not used for security
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	chi "github.com/go-chi/chi/v5"

	"github.com/google/uuid"

	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/services/scanner"
)

// uploadsRoutes mounts the caller's "local" library: tracks uploaded from the
// web UI.
func (h *Handler) uploadsRoutes(r, _ chi.Router) {
	r.Get("/library/local", h.handleLocalSongs)
	r.Post("/library/uploads", h.handleUpload)
	r.Patch("/library/tracks/{id}", h.handleTrackUpdate)
	r.Put("/library/tracks/{id}/cover", h.handleTrackCover)
	r.Delete("/library/tracks/{id}", h.handleTrackDelete)
}

// maxUploadBytes caps a single uploaded audio file (200 MiB — lossless album
// tracks fit comfortably). ponytail: a flat per-request cap, raise it here if
// users need bigger files.
const maxUploadBytes = 200 << 20

// maxCoverBytes caps an uploaded cover image (10 MiB).
const maxCoverBytes = 10 << 20

// songView is the Subsonic-compatible song shape the web UI's TrackList expects.
// It mirrors the Subsonic `Child`, with the cover-art id falling back to the
// album id (as the Subsonic serializer does).
type songView struct {
	ID              string            `json:"id"`
	Title           string            `json:"title"`
	Album           string            `json:"album"`
	Artist          string            `json:"artist"`
	AlbumID         string            `json:"albumId"`
	ArtistID        string            `json:"artistId"`
	CoverArt        string            `json:"coverArt"`
	Duration        int               `json:"duration"`
	BitRate         int               `json:"bitRate,omitempty" validate:"optional"`
	Track           int               `json:"track,omitempty" validate:"optional"`
	Year            int               `json:"year,omitempty" validate:"optional"`
	Composer        string            `json:"composer,omitempty" validate:"optional"`
	Genre           string            `json:"genre,omitempty" validate:"optional"`
	BPM             int               `json:"bpm,omitempty" validate:"optional"`
	ReplayGainTrack float64           `json:"replayGainTrack,omitempty" validate:"optional"`
	ReplayGainAlbum float64           `json:"replayGainAlbum,omitempty" validate:"optional"`
	TitleSort       string            `json:"titleSort,omitempty" validate:"optional"`
	Work            string            `json:"work,omitempty" validate:"optional"`
	MovementName    string            `json:"movementName,omitempty" validate:"optional"`
	MovementNo      int               `json:"movementNumber,omitempty" validate:"optional"`
	Lyrics          string            `json:"lyrics,omitempty" validate:"optional"`
	Participants    []participantView `json:"participants,omitempty" validate:"optional"`
	Suffix          string            `json:"suffix,omitempty" validate:"optional"`
	ContentType     string            `json:"contentType,omitempty" validate:"optional"`
	Size            int64             `json:"size,omitempty" validate:"optional"`
	// Per-user annotation state, populated only on catalog reads (album/artist/
	// song/search/playlist). Absent on upload/admin views, where it is not loaded.
	Starred   *time.Time `json:"starred,omitempty" validate:"optional"`
	Rating    int        `json:"rating,omitempty" validate:"optional"`
	PlayCount int        `json:"playCount,omitempty" validate:"optional"`
	// Created is when the track entered the library.
	Created *time.Time `json:"created,omitempty" validate:"optional"`
	// Unresolved marks a federated-playlist entry not yet matched to a local
	// track: id is empty and only title/artist/album are populated. Resolve it
	// via POST /playlists/{id}/tracks/{position}/resolve before playing.
	Unresolved bool `json:"unresolved,omitempty" validate:"optional"`
	// Remote marks a track not yet downloaded (an on-demand provider result,
	// not a row in the local catalog). Playing it streams progressively — the
	// server can't yet serve byte ranges for it, so seeking isn't available
	// until the background download finishes and it's replayed.
	Remote bool `json:"remote,omitempty" validate:"optional"`
	// Comment is a personal nostalgia note on this track (e.g. "listened to
	// this in college"). Only populated on Hall of Fame entries.
	Comment string `json:"comment,omitempty" validate:"optional"`
}

// songListView is the {"songs": [...]} body shared by every track-list
// endpoint. Build it with songList so songs is never null.
type songListView struct {
	Songs []songView `json:"songs" validate:"required"`
}

func songList(songs []songView) songListView {
	if songs == nil {
		songs = []songView{}
	}
	return songListView{Songs: songs}
}

// participantView mirrors models.Participant locally so the OpenAPI generator
// (swag) can resolve it without cross-package parsing. Same JSON shape.
type participantView struct {
	Role string `json:"role"`
	Name string `json:"name"`
}

func toSongView(t models.Track) songView {
	cover := t.CoverArt
	if cover == "" {
		cover = t.AlbumID
	}
	var participants []participantView
	for _, p := range t.Participants {
		participants = append(participants, participantView{Role: p.Role, Name: p.Name})
	}
	var created *time.Time
	if !t.CreatedAt.IsZero() {
		created = &t.CreatedAt
	}
	return songView{
		Created: created,
		ID:      t.ID, Title: t.Title, Album: t.AlbumName, Artist: t.ArtistName,
		AlbumID: t.AlbumID, ArtistID: t.ArtistID, CoverArt: cover, Duration: t.Duration, BitRate: t.BitRate,
		Track: t.TrackNo, Year: t.Year, Composer: t.Composer, Genre: t.Genre, Suffix: t.Suffix,
		ContentType: t.ContentType, Size: t.Size,
		BPM: t.BPM, ReplayGainTrack: t.ReplayGainTrack, ReplayGainAlbum: t.ReplayGainAlbum,
		TitleSort: t.TitleSort, Work: t.Work, MovementName: t.MovementName, MovementNo: t.MovementNo,
		Lyrics: t.Lyrics, Participants: participants, Unresolved: t.Unresolved, Remote: t.Remote,
	}
}

// handleLocalSongs lists the tracks the caller uploaded, newest first.
//
// @Summary      List my uploaded tracks
// @Tags         library
// @Security     BearerAuth
// @Produce      json
// @Success      200  {object}  songListView
// @Failure      401  {object}  errorResponse
// @Router       /library/local [get]
func (h *Handler) handleLocalSongs(w http.ResponseWriter, r *http.Request) {
	user := userFrom(r.Context())
	tracks, err := h.Catalog.ListUploadedBy(r.Context(), user.ID)
	if err != nil {
		writeInternal(w, err)
		return
	}
	songs := make([]songView, 0, len(tracks))
	for _, t := range tracks {
		songs = append(songs, toSongView(t))
	}
	writeResource(w, http.StatusOK, songList(songs))
}

// handleUpload ingests a single uploaded audio file into the catalog and marks
// the caller as its owner.
//
// @Summary      Upload an audio file
// @Description  Ingests one audio file (max 200 MiB) into the catalog, owned by the caller.
// @Tags         library
// @Security     BearerAuth
// @Accept       multipart/form-data
// @Produce      json
// @Param        file  formData  file  true  "Audio file"
// @Param        path  formData  string  false  "Relative path of the file in an uploaded folder (keeps its sub-directories)"
// @Success      201  {object}  songView
// @Failure      400  {object}  errorResponse  "missing file or unreadable audio"
// @Failure      409  {object}  errorResponse  "same file already in the library (params.trackId)"
// @Failure      413  {object}  errorResponse  "file too large"
// @Failure      415  {object}  errorResponse  "unsupported audio format"
// @Failure      503  {object}  errorResponse  "uploads not configured"
// @Router       /library/uploads [post]
func (h *Handler) handleUpload(w http.ResponseWriter, r *http.Request) {
	user := userFrom(r.Context())
	if h.Scanner == nil {
		writeError(w, http.StatusServiceUnavailable, "unavailable", "uploads are not configured")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxUploadBytes)
	file, header, err := r.FormFile("file")
	if err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeError(w, http.StatusRequestEntityTooLarge, "too_large", "audio file exceeds the 200 MiB limit")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid_body", "missing audio file (multipart field \"file\")")
		return
	}
	defer func() { _ = file.Close() }()

	name := safeFilename(header.Filename)
	if _, ok := scanner.IsAudioFile(name); !ok {
		writeError(w, http.StatusUnsupportedMediaType, "unsupported_type", "unsupported audio format")
		return
	}

	// An optional client-side relative path (folder uploads) keeps the
	// Artist/Album layout on disk; it is sanitized and confined to the user's dir.
	dir := filepath.Join(h.UploadsDir, user.ID, safeRelDir(r.FormValue("path")))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		writeInternal(w, err)
		return
	}
	// Write under a non-audio name first so neither the watcher nor a rescan
	// indexes it before the duplicate check below.
	tmp, sum, err := saveTemp(dir, file)
	if err != nil {
		writeInternal(w, err)
		return
	}
	if id, dup, err := h.Catalog.TrackExistsByMBIDOrHash(r.Context(), "", sum); err != nil || dup {
		_ = os.Remove(tmp)
		if err != nil {
			writeInternal(w, err)
			return
		}
		writeErrorParams(w, http.StatusConflict, "duplicate", "this file is already in the library", map[string]any{"trackId": id})
		return
	}
	dest := uniquePath(dir, name)
	if err := os.Rename(tmp, dest); err != nil {
		_ = os.Remove(tmp)
		writeInternal(w, err)
		return
	}

	trackID, err := h.Scanner.IngestFile(r.Context(), dest)
	if err != nil {
		_ = os.Remove(dest)
		h.Logger.Warn("upload ingest failed", "file", name, "error", err)
		writeError(w, http.StatusBadRequest, "ingest_failed", "could not read the audio file")
		return
	}
	if err := h.Catalog.SetTrackOwner(r.Context(), trackID, user.ID); err != nil {
		writeInternal(w, err)
		return
	}
	t, err := h.Catalog.GetTrack(r.Context(), trackID)
	if err != nil {
		writeInternal(w, err)
		return
	}
	writeResource(w, http.StatusCreated, toSongView(t))
}

// trackTitleRequest renames a track.
type trackTitleRequest struct {
	Title *string `json:"title,omitempty" validate:"optional"`
}

// handleTrackUpdate renames a track the caller uploaded.
//
// @Summary      Rename one of my uploaded tracks
// @Tags         library
// @Security     BearerAuth
// @Accept       json
// @Produce      json
// @Param        id    path  string             true  "Track id"
// @Param        body  body  trackTitleRequest  true  "New title"
// @Success      200  {object}  songView
// @Failure      400  {object}  errorResponse
// @Failure      403  {object}  errorResponse  "not uploaded by the caller"
// @Failure      404  {object}  errorResponse
// @Router       /library/tracks/{id} [patch]
func (h *Handler) handleTrackUpdate(w http.ResponseWriter, r *http.Request) {
	t, ok := h.ownedTrack(w, r)
	if !ok {
		return
	}
	var req trackTitleRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if req.Title != nil {
		title := strings.TrimSpace(*req.Title)
		if title == "" {
			writeError(w, http.StatusBadRequest, "validation", "title must not be empty")
			return
		}
		if err := h.Catalog.SetTrackTitle(r.Context(), t.ID, title); err != nil {
			writeInternal(w, err)
			return
		}
	}
	updated, err := h.Catalog.GetTrack(r.Context(), t.ID)
	if err != nil {
		writeInternal(w, err)
		return
	}
	writeResource(w, http.StatusOK, toSongView(updated))
}

// handleTrackCover replaces the cover art of a track the caller uploaded.
//
// @Summary      Replace the cover of one of my uploaded tracks
// @Tags         library
// @Security     BearerAuth
// @Accept       multipart/form-data
// @Produce      json
// @Param        id    path      string  true  "Track id"
// @Param        file  formData  file    true  "Cover image"
// @Success      200  {object}  songView
// @Failure      400  {object}  errorResponse
// @Failure      403  {object}  errorResponse  "not uploaded by the caller"
// @Failure      404  {object}  errorResponse
// @Failure      415  {object}  errorResponse  "not an image"
// @Router       /library/tracks/{id}/cover [put]
func (h *Handler) handleTrackCover(w http.ResponseWriter, r *http.Request) {
	t, ok := h.ownedTrack(w, r)
	if !ok {
		return
	}
	data, ok := readCoverUpload(w, r)
	if !ok {
		return
	}
	updated, err := h.saveCustomCover(r.Context(), t, data)
	if err != nil {
		writeInternal(w, err)
		return
	}
	writeResource(w, http.StatusOK, toSongView(updated))
}

// coverPath is the on-disk path of a custom cover file.
func coverPath(coversDir, coverID string) string {
	return filepath.Join(coversDir, coverID)
}

// readCoverUpload reads and validates the "file" multipart field as an image.
// On any failure it writes the response and returns ok=false.
func readCoverUpload(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, maxCoverBytes)
	file, _, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_body", "missing image file (multipart field \"file\")")
		return nil, false
	}
	defer func() { _ = file.Close() }()
	data, err := io.ReadAll(file)
	if err != nil {
		writeInternal(w, err)
		return nil, false
	}
	if !strings.HasPrefix(http.DetectContentType(data), "image/") {
		writeError(w, http.StatusUnsupportedMediaType, "unsupported_type", "cover must be an image")
		return nil, false
	}
	return data, true
}

// saveCustomCover writes image data as a fresh cover file, points the track at it
// and removes the track's previous custom cover (never a shared album cover). A
// fresh id each time sidesteps the cover cache (keyed by id), so the new image
// shows immediately. Returns the refreshed track.
func (h *Handler) saveCustomCover(ctx context.Context, t models.Track, data []byte) (models.Track, error) {
	coverID := uuid.NewString()
	if err := os.MkdirAll(h.CoversDir, 0o755); err != nil {
		return models.Track{}, err
	}
	if err := os.WriteFile(coverPath(h.CoversDir, coverID), data, 0o644); err != nil {
		return models.Track{}, err
	}
	if t.CoverArt != "" && t.CoverArt != t.AlbumID {
		_ = os.Remove(coverPath(h.CoversDir, t.CoverArt))
	}
	if err := h.Catalog.SetTrackCover(ctx, t.ID, coverID); err != nil {
		return models.Track{}, err
	}
	return h.Catalog.GetTrack(ctx, t.ID)
}

// handleTrackDelete removes a track the caller uploaded: its catalog row, the
// audio file on disk (so a rescan won't re-ingest it), and any custom cover.
//
// @Summary      Delete one of my uploaded tracks
// @Tags         library
// @Security     BearerAuth
// @Param        id  path  string  true  "Track id"
// @Success      204
// @Failure      403  {object}  errorResponse  "not uploaded by the caller"
// @Failure      404  {object}  errorResponse
// @Router       /library/tracks/{id} [delete]
func (h *Handler) handleTrackDelete(w http.ResponseWriter, r *http.Request) {
	t, ok := h.ownedTrack(w, r)
	if !ok {
		return
	}
	if err := h.Catalog.DeleteTrack(r.Context(), t.ID); err != nil {
		writeInternal(w, err)
		return
	}
	if t.Path != "" {
		_ = os.Remove(t.Path)
	}
	if t.CoverArt != "" && t.CoverArt != t.AlbumID {
		_ = os.Remove(filepath.Join(h.CoversDir, t.CoverArt))
	}
	h.Logger.Info("uploaded track deleted", "track", t.ID, "by", userFrom(r.Context()).Username)
	writeResource(w, http.StatusNoContent, nil)
}

// ownedTrack loads the {id} track and asserts the caller uploaded it. On any
// failure it writes the response and returns ok=false.
func (h *Handler) ownedTrack(w http.ResponseWriter, r *http.Request) (models.Track, bool) {
	user := userFrom(r.Context())
	t, err := h.Catalog.GetTrack(r.Context(), pathParam(r, "id"))
	if isNotFound(err) {
		writeError(w, http.StatusNotFound, "not_found", "track not found")
		return models.Track{}, false
	}
	if err != nil {
		writeInternal(w, err)
		return models.Track{}, false
	}
	if t.UploadedBy == "" || t.UploadedBy != user.ID {
		writeError(w, http.StatusForbidden, "forbidden", "you can only edit tracks you uploaded")
		return models.Track{}, false
	}
	return t, true
}

// safeFilename strips any directory components from an uploaded filename.
func safeFilename(name string) string {
	name = filepath.Base(strings.ReplaceAll(name, "\\", "/"))
	if name == "." || name == "/" || name == "" {
		return "upload"
	}
	return name
}

// uniquePath returns dir/name, prefixing a short unique token if it already
// exists, so same-named uploads never clobber each other.
func uniquePath(dir, name string) string {
	dest := filepath.Join(dir, name)
	if _, err := os.Stat(dest); os.IsNotExist(err) {
		return dest
	}
	return filepath.Join(dir, uuid.NewString()[:8]+"-"+name)
}

// saveTemp streams src into a hidden ".part" file in dir and returns its path
// and md5 (hex, the same digest the scanner stores as the track's file hash).
func saveTemp(dir string, src io.Reader) (string, string, error) {
	out, err := os.CreateTemp(dir, ".upload-*.part")
	if err != nil {
		return "", "", err
	}
	sum := md5.New()
	_, err = io.Copy(io.MultiWriter(out, sum), src)
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		_ = os.Remove(out.Name())
		return "", "", err
	}
	return out.Name(), hex.EncodeToString(sum.Sum(nil)), nil
}

// safeRelDir turns a client-supplied relative file path (e.g. a browser's
// webkitRelativePath "Music/Artist/Album/01.mp3") into its directory part,
// cleaned so it can never escape the upload dir: no "..", no absolute or
// volume prefix. Anything unusable yields "" (the user's root dir).
func safeRelDir(p string) string {
	p = path.Dir(strings.ReplaceAll(p, "\\", "/"))
	p = strings.TrimPrefix(path.Clean("/"+p), "/")
	p = filepath.FromSlash(p)
	if p == "" || !filepath.IsLocal(p) {
		return ""
	}
	return p
}
