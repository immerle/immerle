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
	"path/filepath"
	"regexp"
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

	// formatVersion is the only list format this server understands.
	formatVersion = 1

	// syncedPrefix marks a cover_art this package wrote; the rest is the URL the
	// image came from, which changes with the image.
	syncedPrefix = "synced:"
	// embeddedPrefix marked logos that older versions shipped in the binary.
	embeddedPrefix = "embed:"
)

var (
	// Custom stations have a UUID: a published id can never be one of theirs.
	idPattern      = regexp.MustCompile(`^builtin:[a-z0-9-]{1,64}$`)
	countryPattern = regexp.MustCompile(`^[a-z]{2,3}$`)
)

// Service syncs the built-in stations.
type Service struct {
	repo      *persistence.RadioRepo
	url       string
	coversDir string
	enabled   func() bool
	client    *http.Client
	logger    *slog.Logger
}

// New builds a Service. An empty listURL turns it off; enabled is read before
// each sync, so that a server with radio switched off makes no request.
func New(repo *persistence.RadioRepo, listURL, coversDir string, enabled func() bool, logger *slog.Logger) *Service {
	return &Service{
		repo: repo, url: listURL, coversDir: coversDir, enabled: enabled,
		client: &http.Client{Timeout: 30 * time.Second}, logger: logger,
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
	ID          string `json:"id"`
	Name        string `json:"name"`
	StreamURL   string `json:"streamUrl"`
	HomepageURL string `json:"homepageUrl"`
	Country     string `json:"country"`
	Cover       string `json:"cover"`
}

func (p publishedStation) valid() bool {
	return idPattern.MatchString(p.ID) && countryPattern.MatchString(p.Country) &&
		strings.TrimSpace(p.Name) != "" && utf8.RuneCountInString(p.Name) <= 200 &&
		isHTTPURL(p.StreamURL) && (p.HomepageURL == "" || isHTTPURL(p.HomepageURL))
}

func isHTTPURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != "" && len(raw) <= 2000
}

// SyncNow fetches the list and applies it. A missing logo is not an error: it is
// logged, and tried again at the next sync.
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

	stations := make([]models.RadioStation, 0, len(list.Stations))
	covers := make(map[string]string, len(list.Stations))
	for _, p := range list.Stations {
		if _, seen := covers[p.ID]; seen || !p.valid() {
			s.logger.Warn("skipping an invalid radio station", "id", p.ID)
			continue
		}
		covers[p.ID] = p.Cover
		stations = append(stations, models.RadioStation{
			ID: p.ID, Name: p.Name, StreamURL: p.StreamURL, HomepageURL: p.HomepageURL, Country: p.Country,
		})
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
	return s.syncCovers(ctx, covers)
}

// syncCovers downloads the logos that are new, changed or missing on disk.
func (s *Service) syncCovers(ctx context.Context, covers map[string]string) error {
	current, err := s.repo.List(ctx)
	if err != nil {
		return err
	}
	for _, st := range current {
		cover, listed := covers[st.ID]
		// Older versions let an admin set a logo URL on a built-in: keep it.
		ours := st.CoverArt == "" || strings.HasPrefix(st.CoverArt, syncedPrefix) || strings.HasPrefix(st.CoverArt, embeddedPrefix)
		if !st.Builtin || !listed || !ours {
			continue
		}
		if err := s.syncCover(ctx, st, cover); err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			s.logger.Warn("radio station logo not synced", "id", st.ID, "error", err)
		}
	}
	return nil
}

func (s *Service) syncCover(ctx context.Context, st models.RadioStation, cover string) error {
	path := core.RadioCoverPath(s.coversDir, st.ID)
	if cover == "" {
		if st.CoverArt == "" {
			return nil
		}
		if err := s.repo.SetBuiltinCover(ctx, st.ID, ""); err != nil {
			return err
		}
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
			return err
		}
		return nil
	}
	src, err := s.resolve(cover)
	if err != nil {
		return err
	}
	if st.CoverArt == syncedPrefix+src {
		if _, err := os.Stat(path); err == nil {
			return nil
		}
	}
	data, err := s.fetch(ctx, src, maxCoverBytes)
	if err != nil {
		return err
	}
	switch ctype := http.DetectContentType(data); ctype {
	case "image/webp", "image/png", "image/jpeg":
	default:
		return fmt.Errorf("%s is not an image: %s", src, ctype)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	// Renamed into place, so that a reader never gets half an image.
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		return err
	}
	return s.repo.SetBuiltinCover(ctx, st.ID, syncedPrefix+src)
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
