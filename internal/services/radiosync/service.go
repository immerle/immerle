// Package radiosync keeps the built-in internet radio stations in line with the
// list published by immerle/radio. The database is the only thing the server
// reads from: a sync that fails, for whatever reason, changes nothing.
package radiosync

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/immerle/immerle/internal/core"
	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/persistence"
)

const (
	syncInterval  = 24 * time.Hour
	retryInterval = time.Hour

	maxListBytes  = 5 << 20
	maxCoverBytes = 1 << 20

	// maxDownloads bounds the logos downloaded at the same time.
	maxDownloads = 8

	// formatVersion is the only list format this server understands.
	formatVersion = 1

	// syncedPrefix marks a cover_art this package wrote; the rest is the URL of
	// the image, which changes with the image.
	syncedPrefix = "synced:"
)

var (
	// Custom stations have a UUID: a published id can never be one of theirs.
	idPattern      = regexp.MustCompile(`^builtin:[a-z0-9-]{1,64}$`)
	countryPattern = regexp.MustCompile(`^[a-z]{2,3}$`)
	genrePattern   = regexp.MustCompile(`^[a-z0-9-]{1,32}$`)
)

// Service syncs the built-in stations.
type Service struct {
	repo      *persistence.RadioRepo
	url       string
	coversDir string
	enabled   func() bool
	client    *http.Client
	downloads chan struct{}
	logger    *slog.Logger
}

// New builds a Service. An empty listURL turns it off; enabled is read before
// each sync, so that a server with radio switched off makes no request.
func New(repo *persistence.RadioRepo, listURL, coversDir string, enabled func() bool, logger *slog.Logger) *Service {
	return &Service{
		repo: repo, url: listURL, coversDir: coversDir, enabled: enabled,
		client: &http.Client{Timeout: 30 * time.Second}, downloads: make(chan struct{}, maxDownloads), logger: logger,
	}
}

// Run syncs at startup and then daily, until ctx is done. A failed sync is
// tried again an hour later, as the network may not be up at boot.
func (s *Service) Run(ctx context.Context) {
	if s.url == "" {
		return
	}
	ticker := time.NewTicker(retryInterval)
	defer ticker.Stop()
	var last time.Time
	for {
		if s.enabled() && time.Since(last) >= syncInterval-time.Minute {
			if err := s.SyncNow(ctx); err == nil {
				last = time.Now()
			} else if ctx.Err() == nil {
				s.logger.Warn("radio station sync failed, keeping the current stations", "url", s.url, "error", err)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// publishedStation is one entry of the list. Unknown fields are ignored.
type publishedStation struct {
	ID              string   `json:"id"`
	Name            string   `json:"name"`
	StreamURL       string   `json:"streamUrl"`
	HomepageURL     string   `json:"homepageUrl"`
	Country         string   `json:"country"`
	Genres          []string `json:"genres"`
	Languages       []string `json:"languages"`
	Cover           string   `json:"cover"`
	CoverBackground string   `json:"coverBackground"`
}

func (p publishedStation) valid() bool {
	return idPattern.MatchString(p.ID) && countryPattern.MatchString(p.Country) &&
		strings.TrimSpace(p.Name) != "" && utf8.RuneCountInString(p.Name) <= 200 &&
		isHTTPURL(p.StreamURL) && (p.HomepageURL == "" || isHTTPURL(p.HomepageURL))
}

// codes keeps the values that look like a code: one odd genre is no reason to
// lose a station.
func codes(values []string, pattern *regexp.Regexp) []string {
	return slices.DeleteFunc(slices.Clone(values), func(v string) bool { return !pattern.MatchString(v) })
}

func isHTTPURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != "" && len(raw) <= 2000
}

// SyncNow fetches the list and applies it. Logos are only noted: see Cover.
func (s *Service) SyncNow(ctx context.Context) error {
	raw, err := s.fetch(ctx, s.url, maxListBytes)
	if err != nil {
		return err
	}
	var list struct {
		Version  int                `json:"version"`
		Stations []publishedStation `json:"stations"`
	}
	if err := json.Unmarshal(raw, &list); err != nil {
		return fmt.Errorf("invalid station list: %w", err)
	}
	if list.Version != formatVersion {
		return fmt.Errorf("unsupported station list version %d", list.Version)
	}

	before, err := s.repo.List(ctx)
	if err != nil {
		return err
	}
	// Older versions let an admin set a logo URL on a built-in: keep it.
	chosen := map[string]string{}
	for _, st := range before {
		if st.Builtin && isHTTPURL(st.CoverArt) {
			chosen[st.ID] = st.CoverArt
		}
	}

	stations := make([]models.RadioStation, 0, len(list.Stations))
	seen := make(map[string]bool, len(list.Stations))
	for _, p := range list.Stations {
		if seen[p.ID] || !p.valid() {
			s.logger.Warn("skipping an invalid radio station", "id", p.ID)
			continue
		}
		seen[p.ID] = true
		st := models.RadioStation{
			ID: p.ID, Name: p.Name, StreamURL: p.StreamURL, HomepageURL: p.HomepageURL, Country: p.Country,
			Genres: codes(p.Genres, genrePattern), Languages: codes(p.Languages, countryPattern), CoverArt: chosen[p.ID],
		}
		if st.CoverArt == "" && p.Cover != "" {
			if src, err := s.resolve(p.Cover); err != nil {
				s.logger.Warn("skipping the logo of a radio station", "id", p.ID, "error", err)
			} else {
				st.CoverArt, st.CoverLight = syncedPrefix+src, p.CoverBackground == "light"
			}
		}
		stations = append(stations, st)
	}
	if len(stations) == 0 {
		return errors.New("the station list has no valid station")
	}
	// An entry this server cannot read may be a station it already has: only
	// remove stations when the whole list was understood.
	prune := len(stations) == len(list.Stations)
	if err := s.repo.SyncBuiltins(ctx, stations, prune); err != nil {
		return err
	}
	s.logger.Info("radio stations synced", "stations", len(stations))
	return s.dropOldCovers(ctx, before)
}

// IsSynced tells whether a cover_art is a logo of the published list.
func IsSynced(coverArt string) bool { return strings.HasPrefix(coverArt, syncedPrefix) }

// coverPath is where a synced logo is cached. The published name of a logo
// changes with the image, so a new logo never hides behind an old file.
func (s *Service) coverPath(id, coverArt string) string {
	return core.RadioCoverPath(s.coversDir, id+"-"+path.Base(coverArt))
}

// Cover returns the cached file of a synced logo, which it downloads the first
// time: a server shows a few dozen of the thousands of stations it lists.
func (s *Service) Cover(ctx context.Context, st models.RadioStation) (string, error) {
	file := s.coverPath(st.ID, st.CoverArt)
	if _, err := os.Stat(file); err == nil {
		return file, nil
	}
	if !s.enabled() {
		return "", errors.New("radio is disabled")
	}
	// A page asks for its logos all at once.
	select {
	case s.downloads <- struct{}{}:
		defer func() { <-s.downloads }()
	case <-ctx.Done():
		return "", ctx.Err()
	}
	src := strings.TrimPrefix(st.CoverArt, syncedPrefix)
	data, err := s.fetch(ctx, src, maxCoverBytes)
	if err != nil {
		return "", err
	}
	switch ctype := http.DetectContentType(data); ctype {
	case "image/webp", "image/png", "image/jpeg":
	default:
		return "", fmt.Errorf("%s is not an image: %s", src, ctype)
	}
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return "", err
	}
	// Renamed into place, so that a reader never gets half an image. The name is
	// unique: two requests may download the same logo.
	tmp, err := os.CreateTemp(filepath.Dir(file), "tmp-*")
	if err != nil {
		return "", err
	}
	defer func() { _ = os.Remove(tmp.Name()) }()
	_, err = tmp.Write(data)
	if err := errors.Join(err, tmp.Close()); err != nil {
		return "", err
	}
	return file, os.Rename(tmp.Name(), file)
}

// dropOldCovers removes the cached logos that the last sync replaced or removed.
func (s *Service) dropOldCovers(ctx context.Context, before []models.RadioStation) error {
	after, err := s.repo.List(ctx)
	if err != nil {
		return err
	}
	current := make(map[string]string, len(after))
	for _, st := range after {
		current[st.ID] = st.CoverArt
	}
	for _, st := range before {
		if IsSynced(st.CoverArt) && current[st.ID] != st.CoverArt {
			if err := os.Remove(s.coverPath(st.ID, st.CoverArt)); err != nil && !os.IsNotExist(err) {
				return err
			}
		}
	}
	return nil
}

// resolve turns the relative path of a cover into a URL. The list may only point
// at its own host: it must not make the server call anything else.
func (s *Service) resolve(cover string) (string, error) {
	base, err := url.Parse(s.url)
	if err != nil {
		return "", err
	}
	u, err := base.Parse(cover)
	if err != nil {
		return "", err
	}
	if u.Scheme != base.Scheme || u.Host != base.Host {
		return "", fmt.Errorf("cover %q is not on %s", cover, base.Host)
	}
	return u.String(), nil
}

// fetch GETs a URL, refusing an answer over limit bytes.
func (s *Service) fetch(ctx context.Context, src string, limit int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, src, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "immerle")
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GET %s: %s", src, resp.Status)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("GET %s: over %d bytes", src, limit)
	}
	return data, nil
}
