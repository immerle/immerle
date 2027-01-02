package immerle

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	chi "github.com/go-chi/chi/v5"

	"github.com/immerle/immerle/internal/api/httputil"
	"github.com/immerle/immerle/internal/core"
	"github.com/immerle/immerle/internal/lib/netguard"
	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/persistence"
	"github.com/immerle/immerle/internal/services/radiosync"
)

// radioRoutes mounts internet radio: listing and likes for everyone, station
// CRUD and the feature toggle for admins. Admin routes go on admin, which is
// already under /admin and admin-only.
func (h *Handler) radioRoutes(r, admin chi.Router) {
	r.Get("/radio", h.handleRadioList)
	r.Get("/radio/countries", h.handleRadioCountries)
	r.Get("/radio/search", h.handleRadioSearch)
	r.Get("/radio/stations/{id}", h.handleRadioGet)
	r.Put("/radio/stations/{id}/like", h.handleRadioLike)
	r.Delete("/radio/stations/{id}/like", h.handleRadioUnlike)

	admin.Get("/radio", h.handleRadioAdmin)
	admin.Put("/radio", h.handleRadioToggle)
	admin.Post("/radio/stations", h.handleRadioCreate)
	admin.Post("/radio/import", h.handleRadioImport)
	admin.Post("/radio/unshare", h.handleRadioUnshare)
	admin.Put("/radio/stations/{id}", h.handleRadioUpdate)
	admin.Delete("/radio/stations/{id}", h.handleRadioDelete)
}

// radioCoverClient fetches station logos with a bounded timeout.
var radioCoverClient = netguard.NewClient(12 * time.Second)

// maxRadioCoverBytes caps a fetched station logo (5 MiB).
const maxRadioCoverBytes = 5 << 20

// radioEnabled reports whether internet radio is on (default on when settings
// are unavailable, e.g. in tests).
func (h *Handler) radioEnabled() bool {
	return h.Settings == nil || h.Settings.RadioEnabled()
}

// radioPathID returns the {id} path param, percent-decoded so station ids that
// contain ':' (e.g. "builtin:nrj") match whether or not the client encoded them
// (chi does not decode path params).
func radioPathID(r *http.Request) string {
	id := pathParam(r, "id")
	if dec, err := url.PathUnescape(id); err == nil {
		return dec
	}
	return id
}

type stationView struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	StreamURL   string `json:"streamUrl"`
	HomepageURL string `json:"homepageUrl"`
	// Country is the station group code (e.g. "fr", "gb", "int").
	Country string `json:"country"`
	// Genres are codes such as "jazz"; Languages are ISO 639 codes.
	Genres    []string `json:"genres" validate:"required"`
	Languages []string `json:"languages" validate:"required"`
	Builtin   bool     `json:"builtin"`
	// Shared is true for a catalogue station an admin added for everyone.
	Shared bool `json:"shared"`
	// Deletable is false for built-in stations (they can be edited, not removed).
	Deletable bool `json:"deletable"`
	// HasCover tells clients whether to load the station cover endpoint.
	HasCover bool `json:"hasCover"`
	// CoverLight asks for a light background under the logo.
	CoverLight bool `json:"coverLight"`
	// CoverURL is the external logo source URL (for prefilling the admin edit
	// form). Empty for built-ins, whose logo comes with the station list.
	CoverURL string `json:"coverUrl"`
	// Liked is true when the caller has favorited this station.
	Liked bool `json:"liked"`
	// LikedAt is when, for the liked ones.
	LikedAt *time.Time `json:"likedAt,omitempty" validate:"optional"`
}

// stationListView is the GET /radio body (stations is never null).
type stationListView struct {
	Stations []stationView `json:"stations" validate:"required"`
	// Catalogue tells whether there are more stations to search.
	Catalogue bool `json:"catalogue"`
}

// radioCountriesView is the GET /radio/countries body, by country code.
type radioCountriesView struct {
	Countries map[string]radioCountryView `json:"countries" validate:"required"`
}

// radioCountryView counts the stations of a country, and those in each language.
type radioCountryView struct {
	Count     int            `json:"count"`
	Languages map[string]int `json:"languages" validate:"required"`
}

// radioPageView is the GET /radio/search body.
type radioPageView struct {
	Stations []stationView `json:"stations" validate:"required"`
	// Next is the offset of the next page, absent on the last one.
	Next *int `json:"next,omitempty" validate:"optional"`
	// Total, Genres and Languages (the number of stations each would give) only
	// come with the first page.
	Total     int            `json:"total"`
	Genres    map[string]int `json:"genres" validate:"required"`
	Languages map[string]int `json:"languages" validate:"required"`
}

func toStationView(s models.RadioStation) stationView {
	coverURL := ""
	if strings.HasPrefix(s.CoverArt, "http") {
		coverURL = s.CoverArt
	}
	var likedAt *time.Time
	if s.Liked {
		likedAt = &s.LikedAt
	}
	return stationView{
		ID: s.ID, Name: s.Name, StreamURL: s.StreamURL, HomepageURL: s.HomepageURL,
		Country: s.Country, Genres: s.Genres, Languages: s.Languages, Builtin: s.Builtin, Shared: s.Shared, Deletable: !s.Builtin,
		HasCover: s.CoverArt != "", CoverLight: s.CoverLight, CoverURL: coverURL, Liked: s.Liked, LikedAt: likedAt,
	}
}

// handleRadioList lists the stations the user kept and those of the admin. A
// server without a catalogue lists all it has.
//
// @Summary      List the kept radio stations
// @Tags         radio
// @Security     BearerAuth
// @Produce      json
// @Success      200  {object}  stationListView
// @Failure      404  {object}  errorResponse
// @Router       /radio [get]
func (h *Handler) handleRadioList(w http.ResponseWriter, r *http.Request) {
	if !h.radioEnabled() || h.Radio == nil {
		writeError(w, http.StatusNotFound, "disabled", "radio is disabled")
		return
	}
	stations, err := h.radioStations(r)
	if err != nil {
		writeInternal(w, err)
		return
	}
	views := make([]stationView, 0, len(stations))
	for _, s := range stations {
		views = append(views, toStationView(s))
	}
	writeResource(w, http.StatusOK, stationListView{Stations: views, Catalogue: h.RadioSync.On()})
}

func (h *Handler) radioStations(r *http.Request) ([]models.RadioStation, error) {
	list := h.Radio.ListForUser
	if h.RadioSync.On() {
		list = h.Radio.ListKept
	}
	return list(r.Context(), userFrom(r.Context()).ID)
}

// radioImportRequest picks stations of the catalogue: the ones in IDs, or else the
// Top of each country.
type radioImportRequest struct {
	IDs []string `json:"ids,omitempty" validate:"optional"`
	// Countries are codes; none is the whole catalogue.
	Countries []string `json:"countries,omitempty" validate:"optional"`
	Genre     string   `json:"genre,omitempty" validate:"optional"`
	Language  string   `json:"language,omitempty" validate:"optional"`
	Top       int      `json:"top,omitempty" validate:"optional"`
	// Preview counts without adding anything.
	Preview bool `json:"preview,omitempty" validate:"optional"`
}

type radioImportView struct {
	// Found is how many stations match, Added how many were not shared yet.
	Found int `json:"found"`
	Added int `json:"added"`
}

const (
	maxImportTop       = 50
	maxImportCountries = 50
	// maxSharedStations bounds a list that some clients show in one piece.
	maxSharedStations = 500
)

// handleRadioImport adds stations of the catalogue for everyone.
//
// @Summary      Add catalogue stations for every user
// @Tags         admin
// @Security     BearerAuth
// @Accept       json
// @Produce      json
// @Param        body  body  radioImportRequest  true  "What to add"
// @Success      200  {object}  radioImportView
// @Failure      400  {object}  errorResponse
// @Failure      404  {object}  errorResponse
// @Failure      502  {object}  errorResponse
// @Router       /admin/radio/import [post]
func (h *Handler) handleRadioImport(w http.ResponseWriter, r *http.Request) {
	var req radioImportRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if !h.RadioSync.On() {
		h.writeCatalogueError(w, r, radiosync.ErrOff)
		return
	}
	if len(req.IDs) > maxImportTop || len(req.Countries) > maxImportCountries || (len(req.IDs) == 0 && (req.Top < 1 || req.Top > maxImportTop)) {
		writeError(w, http.StatusBadRequest, "invalid_import", "pick up to 50 countries, and a top of 1 to 50")
		return
	}
	// A client that leaves must not stop it halfway.
	ctx := context.WithoutCancel(r.Context())
	var picked []models.RadioStation
	var err error
	if len(req.IDs) == 0 {
		picked, err = h.RadioSync.Top(ctx, req.Countries, req.Genre, req.Language, req.Top)
	}
	for _, id := range req.IDs {
		var st models.RadioStation
		if st, err = h.RadioSync.Station(ctx, id); err != nil {
			break
		}
		picked = append(picked, st)
	}
	if err != nil {
		h.writeCatalogueError(w, r, err)
		return
	}
	stored, err := h.Radio.List(ctx)
	if err != nil {
		writeInternal(w, err)
		return
	}
	shared := map[string]bool{}
	for _, st := range stored {
		if st.Shared {
			shared[st.ID] = true
		}
	}
	before := len(shared)
	for _, st := range picked {
		shared[st.ID] = true
	}
	view := radioImportView{Found: len(picked), Added: len(shared) - before}
	if req.Preview {
		writeResource(w, http.StatusOK, view)
		return
	}
	if len(shared) > maxSharedStations {
		writeError(w, http.StatusBadRequest, "too_many_stations", "a server shares up to 500 stations")
		return
	}
	if err := h.RadioSync.Share(ctx, picked); err != nil {
		writeInternal(w, err)
		return
	}
	writeResource(w, http.StatusOK, view)
}

type radioUnshareRequest struct {
	IDs []string `json:"ids" validate:"required"`
}

// handleRadioUnshare takes back stations added for everyone. Users who like them
// keep them.
//
// @Summary      Take back stations added for every user
// @Tags         admin
// @Security     BearerAuth
// @Accept       json
// @Param        body  body  radioUnshareRequest  true  "Station ids"
// @Success      204
// @Failure      400  {object}  errorResponse
// @Router       /admin/radio/unshare [post]
func (h *Handler) handleRadioUnshare(w http.ResponseWriter, r *http.Request) {
	var req radioUnshareRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if len(req.IDs) > maxSharedStations {
		writeError(w, http.StatusBadRequest, "too_many_stations", "up to 500 stations at a time")
		return
	}
	if err := h.Radio.SetShared(r.Context(), req.IDs, false); err != nil {
		writeInternal(w, err)
		return
	}
	writeResource(w, http.StatusNoContent, nil)
}

// handleRadioCountries lists the countries of the station catalogue.
//
// @Summary      List the countries of the radio catalogue
// @Tags         radio
// @Security     BearerAuth
// @Produce      json
// @Success      200  {object}  radioCountriesView
// @Failure      404  {object}  errorResponse
// @Failure      502  {object}  errorResponse
// @Router       /radio/countries [get]
func (h *Handler) handleRadioCountries(w http.ResponseWriter, r *http.Request) {
	countries, err := h.RadioSync.Countries(r.Context())
	if err != nil {
		h.writeCatalogueError(w, r, err)
		return
	}
	views := make(map[string]radioCountryView, len(countries))
	for code, c := range countries {
		views[code] = radioCountryView(c)
	}
	writeResource(w, http.StatusOK, radioCountriesView{Countries: views})
}

// handleRadioSearch searches the station catalogue, page by page.
//
// @Summary      Search the radio catalogue
// @Tags         radio
// @Security     BearerAuth
// @Produce      json
// @Param        q         query  string  false  "Words of a name, a country, a genre or a language"
// @Param        country   query  string  false  "Country code"
// @Param        genre     query  string  false  "Genre code"
// @Param        language  query  string  false  "Language code"
// @Param        offset    query  int     false  "The next of the page before"
// @Success      200  {object}  radioPageView
// @Failure      404  {object}  errorResponse
// @Failure      502  {object}  errorResponse
// @Router       /radio/search [get]
func (h *Handler) handleRadioSearch(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	offset, _ := strconv.Atoi(q.Get("offset"))
	page, err := h.RadioSync.Search(r.Context(), radiosync.Query{
		Text: q.Get("q"), Country: q.Get("country"), Genre: q.Get("genre"), Language: q.Get("language"), Offset: offset,
	})
	if err != nil {
		h.writeCatalogueError(w, r, err)
		return
	}
	liked, err := h.Radio.LikedIDs(r.Context(), userFrom(r.Context()).ID)
	if err != nil {
		writeInternal(w, err)
		return
	}
	views := make([]stationView, 0, len(page.Stations))
	for _, s := range page.Stations {
		s.LikedAt, s.Liked = liked[s.ID]
		views = append(views, toStationView(s))
	}
	writeResource(w, http.StatusOK, radioPageView{Stations: views, Next: page.Next, Total: page.Total, Genres: page.Genres, Languages: page.Languages})
}

// handleRadioGet returns a station, kept or not.
//
// @Summary      Get a radio station
// @Tags         radio
// @Security     BearerAuth
// @Produce      json
// @Param        id  path  string  true  "Station id"
// @Success      200  {object}  stationView
// @Failure      404  {object}  errorResponse
// @Failure      502  {object}  errorResponse
// @Router       /radio/stations/{id} [get]
func (h *Handler) handleRadioGet(w http.ResponseWriter, r *http.Request) {
	if !h.radioEnabled() || h.Radio == nil {
		writeError(w, http.StatusNotFound, "disabled", "radio is disabled")
		return
	}
	st, err := h.radioStation(r)
	if err != nil {
		h.writeCatalogueError(w, r, err)
		return
	}
	liked, err := h.Radio.LikedIDs(r.Context(), userFrom(r.Context()).ID)
	if err != nil {
		writeInternal(w, err)
		return
	}
	st.LikedAt, st.Liked = liked[st.ID]
	writeResource(w, http.StatusOK, toStationView(st))
}

// radioStation finds the station of the path here, then in the catalogue.
func (h *Handler) radioStation(r *http.Request) (models.RadioStation, error) {
	id := radioPathID(r)
	st, err := h.Radio.Get(r.Context(), id)
	if errors.Is(err, persistence.ErrNotFound) && h.RadioSync.On() {
		return h.RadioSync.Station(r.Context(), id)
	}
	return st, err
}

func (h *Handler) writeCatalogueError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, radiosync.ErrOff):
		writeError(w, http.StatusNotFound, "disabled", "this server has no radio catalogue")
	case errors.Is(err, persistence.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found", "station not found")
	default:
		if r.Context().Err() == nil {
			h.Logger.Warn("radio catalogue not available", "error", err)
		}
		writeError(w, http.StatusBadGateway, "catalogue_unavailable", "the radio catalogue does not answer")
	}
}

// handleRadioLike favorites a station for the caller.
//
// @Summary      Like a radio station
// @Tags         radio
// @Security     BearerAuth
// @Param        id  path  string  true  "Station id"
// @Success      204
// @Failure      404  {object}  errorResponse
// @Router       /radio/stations/{id}/like [put]
func (h *Handler) handleRadioLike(w http.ResponseWriter, r *http.Request) { h.setRadioLike(w, r, true) }

// handleRadioUnlike removes a station from the caller's favorites.
//
// @Summary      Unlike a radio station
// @Tags         radio
// @Security     BearerAuth
// @Param        id  path  string  true  "Station id"
// @Success      204
// @Router       /radio/stations/{id}/like [delete]
func (h *Handler) handleRadioUnlike(w http.ResponseWriter, r *http.Request) {
	h.setRadioLike(w, r, false)
}

func (h *Handler) setRadioLike(w http.ResponseWriter, r *http.Request, liked bool) {
	if !h.radioEnabled() || h.Radio == nil {
		writeError(w, http.StatusNotFound, "disabled", "radio is disabled")
		return
	}
	id := radioPathID(r)
	if liked && h.RadioSync.On() {
		if err := h.RadioSync.Keep(r.Context(), id); err != nil {
			h.writeCatalogueError(w, r, err)
			return
		}
	} else if _, err := h.Radio.Get(r.Context(), id); err != nil {
		writeLookupError(w, err, "station not found")
		return
	}
	if err := h.Radio.SetLiked(r.Context(), userFrom(r.Context()).ID, id, liked); err != nil {
		writeInternal(w, err)
		return
	}
	writeResource(w, http.StatusNoContent, nil)
}

// radioRequest is the admin create/update body.
type radioRequest struct {
	Name        string `json:"name" validate:"optional"`
	StreamURL   string `json:"streamUrl" validate:"optional"`
	HomepageURL string `json:"homepageUrl" validate:"optional"`
	// CoverURL is the station logo source URL (fetched + cached server-side).
	CoverURL string `json:"coverUrl" validate:"optional"`
}

// writeRadioError maps a core.RadioService error to its REST response.
func writeRadioError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, core.ErrInvalidStation), errors.Is(err, core.ErrBuiltinStation):
		writeError(w, http.StatusBadRequest, "validation", err.Error())
	default:
		writeLookupError(w, err, "station not found")
	}
}

// handleRadioCreate adds a custom station (admin only).
//
// @Summary      Create a radio station
// @Tags         admin
// @Security     BearerAuth
// @Accept       json
// @Produce      json
// @Param        body  body  radioRequest  true  "Station"
// @Success      201  {object}  stationView
// @Failure      400  {object}  errorResponse
// @Router       /admin/radio/stations [post]
func (h *Handler) handleRadioCreate(w http.ResponseWriter, r *http.Request) {
	if h.Radio == nil {
		writeError(w, http.StatusServiceUnavailable, "unavailable", "radio not available")
		return
	}
	var req radioRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	st, err := h.Services.Radio.Create(r.Context(), models.RadioStation{
		Name: req.Name, StreamURL: req.StreamURL, HomepageURL: req.HomepageURL, CoverArt: req.CoverURL,
	})
	if err != nil {
		writeRadioError(w, err)
		return
	}
	writeResource(w, http.StatusCreated, toStationView(st))
}

// handleRadioUpdate edits a station (admin only; built-ins are editable).
//
// @Summary      Update a radio station
// @Tags         admin
// @Security     BearerAuth
// @Accept       json
// @Produce      json
// @Param        id    path  string        true  "Station id"
// @Param        body  body  radioRequest  true  "Station"
// @Success      200  {object}  stationView
// @Failure      404  {object}  errorResponse
// @Router       /admin/radio/stations/{id} [put]
func (h *Handler) handleRadioUpdate(w http.ResponseWriter, r *http.Request) {
	if h.Radio == nil {
		writeError(w, http.StatusServiceUnavailable, "unavailable", "radio not available")
		return
	}
	var req radioRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	before, st, err := h.Services.Radio.Update(r.Context(), radioPathID(r), func(st *models.RadioStation) {
		if strings.TrimSpace(req.Name) != "" {
			st.Name = req.Name
		}
		if strings.HasPrefix(strings.TrimSpace(req.StreamURL), "http") {
			st.StreamURL = req.StreamURL
		}
		st.HomepageURL = req.HomepageURL
		st.CoverArt = req.CoverURL
	})
	if err != nil {
		writeRadioError(w, err)
		return
	}
	if st.CoverArt != before.CoverArt {
		// The logo changed: drop the stale cached image so the next request
		// re-fetches from the new source.
		_ = os.Remove(core.RadioCoverPath(h.CoversDir, st.ID))
	}
	writeResource(w, http.StatusOK, toStationView(st))
}

// handleRadioDelete removes a custom station (admin only; built-ins can't be
// deleted).
//
// @Summary      Delete a radio station
// @Tags         admin
// @Security     BearerAuth
// @Param        id  path  string  true  "Station id"
// @Success      204
// @Failure      400  {object}  errorResponse
// @Router       /admin/radio/stations/{id} [delete]
func (h *Handler) handleRadioDelete(w http.ResponseWriter, r *http.Request) {
	if h.Radio == nil {
		writeError(w, http.StatusServiceUnavailable, "unavailable", "radio not available")
		return
	}
	id := radioPathID(r)
	if err := h.Services.Radio.Delete(r.Context(), id); err != nil {
		writeRadioError(w, err)
		return
	}
	_ = os.Remove(core.RadioCoverPath(h.CoversDir, id)) // drop the cached logo too
	writeResource(w, http.StatusNoContent, nil)
}

// --- station logo (cached + served locally) ---

// handleRadioCover serves a station's logo, fetching and caching it locally on
// first request. Public (logos aren't sensitive) so clients load it as a plain
// <img>; fetching server-side also avoids mixed-content for http-only logos on https.
//
// @Summary      Station logo
// @Tags         radio
// @Produce      image/png
// @Param        id  path  string  true  "Station id"
// @Success      200
// @Failure      404  {object}  errorResponse
// @Router       /radio/stations/{id}/cover [get]
func (h *Handler) handleRadioCover(w http.ResponseWriter, r *http.Request) {
	if h.Radio == nil {
		http.NotFound(w, r)
		return
	}
	id := radioPathID(r)
	st, err := h.radioStation(r)
	if err != nil || st.CoverArt == "" {
		http.NotFound(w, r)
		return
	}
	if radiosync.IsSynced(st.CoverArt) {
		if h.RadioSync == nil {
			http.NotFound(w, r)
			return
		}
		file, err := h.RadioSync.Cover(r.Context(), st)
		if err != nil {
			if r.Context().Err() == nil {
				h.Logger.Warn("radio station logo not available", "id", id, "error", err)
			}
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=86400")
		http.ServeFile(w, r, file)
		return
	}
	path := core.RadioCoverPath(h.CoversDir, id)
	if _, err := os.Stat(path); err == nil {
		w.Header().Set("Cache-Control", "public, max-age=86400")
		http.ServeFile(w, r, path)
		return
	}
	data, ctype, err := fetchRadioCover(r.Context(), st.CoverArt)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err == nil {
		_ = os.WriteFile(path, data, 0o644)
	}
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Cache-Control", "public, max-age=86400")
	_, _ = w.Write(data)
}

// fetchRadioCover downloads a logo, enforcing an image content-type and a size cap.
func fetchRadioCover(ctx context.Context, url string) ([]byte, string, error) {
	if err := httputil.ValidateFetchURL(ctx, url); err != nil {
		return nil, "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("User-Agent", "immerle")
	resp, err := radioCoverClient.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("cover fetch %s: %s", url, resp.Status)
	}
	ctype := resp.Header.Get("Content-Type")
	if !strings.HasPrefix(ctype, "image/") {
		return nil, "", fmt.Errorf("cover is not an image: %s", ctype)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxRadioCoverBytes))
	if err != nil {
		return nil, "", err
	}
	return data, ctype, nil
}

// --- feature toggle ---

func (h *Handler) radioStatus() featureStatusView {
	return featureStatusView{Enabled: h.radioEnabled()}
}

// handleRadioAdmin reports whether the radio feature is enabled.
//
// @Summary      Get the radio feature state
// @Tags         admin
// @Security     BearerAuth
// @Produce      json
// @Success      200  {object}  featureStatusView
// @Router       /admin/radio [get]
func (h *Handler) handleRadioAdmin(w http.ResponseWriter, r *http.Request) {
	writeResource(w, http.StatusOK, h.radioStatus())
}

// handleRadioToggle turns internet radio on or off (hot).
//
// @Summary      Toggle the radio feature
// @Tags         admin
// @Security     BearerAuth
// @Accept       json
// @Produce      json
// @Param        body  body  radioToggleRequest  true  "Enable or disable"
// @Success      200  {object}  featureStatusView
// @Failure      400  {object}  errorResponse
// @Router       /admin/radio [put]
func (h *Handler) handleRadioToggle(w http.ResponseWriter, r *http.Request) {
	if h.Settings == nil {
		writeError(w, http.StatusServiceUnavailable, "unavailable", "settings not available")
		return
	}
	var req radioToggleRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if req.Enabled == nil {
		writeError(w, http.StatusBadRequest, "validation", "enabled is required")
		return
	}
	next := h.Settings.Get()
	next.Radio.Enabled = *req.Enabled
	if _, _, err := h.Settings.Update(next); err != nil {
		writeInternal(w, err)
		return
	}
	h.Logger.Info("radio toggled", "enabled", *req.Enabled, "by", userFrom(r.Context()).Username)
	writeResource(w, http.StatusOK, h.radioStatus())
}

// radioToggleRequest is the admin on/off body.
type radioToggleRequest struct {
	Enabled *bool `json:"enabled,omitempty" validate:"optional"`
}
