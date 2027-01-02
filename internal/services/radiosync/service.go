// Package radiosync is the link with the station catalogue of immerle/radio. The
// catalogue stays there: this server asks for the page it shows, and only stores
// the stations its users keep, which it refreshes daily. Without the catalogue,
// the kept stations still work.
package radiosync

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"golang.org/x/sync/errgroup"

	"github.com/immerle/immerle/internal/core"
	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/persistence"
)

const (
	refreshInterval = 24 * time.Hour
	retryInterval   = time.Hour

	// answerTTL is how long an answer of the catalogue is reused.
	answerTTL = time.Hour
	// maxAnswers and maxSeen bound what is kept in memory.
	maxAnswers = 500
	maxSeen    = 5000

	maxAnswerBytes = 1 << 20
	maxCoverBytes  = 1 << 20
	// coverTTL is how long the logo of a station nobody kept stays on disk.
	coverTTL = 30 * 24 * time.Hour

	// maxDownloads bounds the logos downloaded at the same time.
	maxDownloads = 8

	// formatVersion is the only format this server understands.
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

// ErrOff is returned when the server has no catalogue, or radio is disabled.
var ErrOff = errors.New("the radio catalogue is off")

var errNotFound = errors.New("not found")

// Service reads the catalogue and refreshes the stations kept from it.
type Service struct {
	repo      *persistence.RadioRepo
	url       string
	coversDir string
	enabled   func() bool
	client    *http.Client
	downloads chan struct{}
	logger    *slog.Logger

	mu      sync.Mutex
	answers map[string]answer
	// seen has the stations of the last answers: their logos are asked for next.
	seen map[string]models.RadioStation
}

type answer struct {
	value any
	at    time.Time
}

// New builds a Service on the address of a catalogue. An empty one turns it off;
// enabled is read before each request, so that a server with radio switched off
// makes none.
func New(repo *persistence.RadioRepo, catalogueURL, coversDir string, enabled func() bool, logger *slog.Logger) *Service {
	if catalogueURL != "" && !strings.HasSuffix(catalogueURL, "/") {
		catalogueURL += "/"
	}
	return &Service{
		repo: repo, url: catalogueURL, coversDir: coversDir, enabled: enabled,
		client: &http.Client{Timeout: 15 * time.Second}, downloads: make(chan struct{}, maxDownloads), logger: logger,
		answers: map[string]answer{}, seen: map[string]models.RadioStation{},
	}
}

// On reports whether there is a catalogue to browse.
func (s *Service) On() bool { return s != nil && s.url != "" && s.enabled() }

// publishedStation is a station of the catalogue. Unknown fields are ignored.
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

// station checks what was published, as it comes from another server.
func (s *Service) station(p publishedStation) (models.RadioStation, bool) {
	if !idPattern.MatchString(p.ID) || !countryPattern.MatchString(p.Country) ||
		strings.TrimSpace(p.Name) == "" || utf8.RuneCountInString(p.Name) > 200 ||
		!isHTTPURL(p.StreamURL) || (p.HomepageURL != "" && !isHTTPURL(p.HomepageURL)) {
		return models.RadioStation{}, false
	}
	st := models.RadioStation{
		ID: p.ID, Name: p.Name, StreamURL: p.StreamURL, HomepageURL: p.HomepageURL, Country: p.Country, Builtin: true,
		Genres: codes(p.Genres, genrePattern), Languages: codes(p.Languages, countryPattern),
	}
	if p.Cover != "" {
		if src, err := s.resolve(p.Cover); err != nil {
			s.logger.Warn("skipping the logo of a radio station", "id", p.ID, "error", err)
		} else {
			st.CoverArt, st.CoverLight = syncedPrefix+src, p.CoverBackground == "light"
		}
	}
	return st, true
}

// codes keeps the values that look like a code: one odd genre is no reason to
// lose a station.
func codes(values []string, pattern *regexp.Regexp) []string {
	out := slices.DeleteFunc(slices.Clone(values), func(v string) bool { return !pattern.MatchString(v) })
	if out == nil {
		return []string{}
	}
	return out
}

func isHTTPURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != "" && len(raw) <= 2000
}

// Query is a search of the catalogue; every field is optional.
type Query struct {
	Text, Country, Genre, Language string
	Offset                         int
}

// Page is one page of stations. Total, Genres and Languages (how many stations
// each would give) only come with the first one.
type Page struct {
	Stations  []models.RadioStation
	Next      *int
	Total     int
	Genres    map[string]int
	Languages map[string]int
}

// Search returns a page of the catalogue.
func (s *Service) Search(ctx context.Context, q Query) (Page, error) {
	params := url.Values{}
	for k, v := range map[string]string{"q": strings.Join(strings.Fields(strings.ToLower(q.Text)), " "), "country": q.Country, "genre": q.Genre, "language": q.Language} {
		if v != "" {
			params.Set(k, v)
		}
	}
	if q.Offset > 0 {
		params.Set("offset", strconv.Itoa(q.Offset))
	}
	return ask(ctx, s, "search?"+params.Encode(), func(raw []byte) (Page, error) {
		var got struct {
			Version   int                `json:"version"`
			Stations  []publishedStation `json:"stations"`
			Next      *int               `json:"next"`
			Total     int                `json:"total"`
			Genres    map[string]int     `json:"genres"`
			Languages map[string]int     `json:"languages"`
		}
		if err := json.Unmarshal(raw, &got); err != nil {
			return Page{}, err
		}
		if got.Version != formatVersion {
			return Page{}, fmt.Errorf("unsupported version %d", got.Version)
		}
		page := Page{Stations: []models.RadioStation{}, Next: got.Next, Total: got.Total, Genres: counts(got.Genres, genrePattern), Languages: counts(got.Languages, countryPattern)}
		for _, p := range got.Stations {
			if st, ok := s.station(p); ok {
				page.Stations = append(page.Stations, st)
			}
		}
		s.remember(page.Stations)
		return page, nil
	})
}

func counts(all map[string]int, pattern *regexp.Regexp) map[string]int {
	maps.DeleteFunc(all, func(code string, _ int) bool { return !pattern.MatchString(code) })
	if all == nil {
		return map[string]int{}
	}
	return all
}

// Country is what the catalogue has for a country.
type Country struct {
	Count     int
	Languages map[string]int
}

// Countries returns the countries of the catalogue, by code.
func (s *Service) Countries(ctx context.Context) (map[string]Country, error) {
	return ask(ctx, s, "countries.json", func(raw []byte) (map[string]Country, error) {
		var got struct {
			Version   int                `json:"version"`
			Countries map[string]Country `json:"countries"`
		}
		if err := json.Unmarshal(raw, &got); err != nil {
			return nil, err
		}
		if got.Version != formatVersion || len(got.Countries) == 0 {
			return nil, fmt.Errorf("no country in version %d", got.Version)
		}
		out := make(map[string]Country, len(got.Countries))
		for code, c := range got.Countries {
			if countryPattern.MatchString(code) && c.Count > 0 {
				c.Languages = counts(c.Languages, countryPattern)
				out[code] = c
			}
		}
		return out, nil
	})
}

// Station returns a station of the catalogue, kept or not.
func (s *Service) Station(ctx context.Context, id string) (models.RadioStation, error) {
	s.mu.Lock()
	st, ok := s.seen[id]
	s.mu.Unlock()
	if ok {
		return st, nil
	}
	st, err := s.published(ctx, id)
	if err == nil {
		s.remember([]models.RadioStation{st})
	}
	return st, err
}

// published asks the catalogue for a station, whatever is known here. It returns
// persistence.ErrNotFound when the catalogue does not have it.
func (s *Service) published(ctx context.Context, id string) (models.RadioStation, error) {
	if !idPattern.MatchString(id) {
		return models.RadioStation{}, persistence.ErrNotFound
	}
	if !s.On() {
		return models.RadioStation{}, ErrOff
	}
	raw, err := s.fetch(ctx, s.url+"stations/"+strings.TrimPrefix(id, "builtin:")+".json", maxAnswerBytes)
	if errors.Is(err, errNotFound) {
		return models.RadioStation{}, persistence.ErrNotFound
	}
	if err != nil {
		return models.RadioStation{}, err
	}
	var p publishedStation
	if err := json.Unmarshal(raw, &p); err != nil {
		return models.RadioStation{}, fmt.Errorf("invalid station: %w", err)
	}
	st, ok := s.station(p)
	if !ok || st.ID != id {
		return models.RadioStation{}, fmt.Errorf("invalid station %s", id)
	}
	return st, nil
}

// Keep stores a station of the catalogue, so that it can be liked. A station that
// is already here is left alone.
func (s *Service) Keep(ctx context.Context, id string) error {
	if _, err := s.repo.Get(ctx, id); !errors.Is(err, persistence.ErrNotFound) {
		return err
	}
	st, err := s.Station(ctx, id)
	if err != nil {
		return err
	}
	return s.repo.SaveBuiltin(ctx, st)
}

// Top returns the most popular stations of each country, or of the whole
// catalogue without one.
func (s *Service) Top(ctx context.Context, countries []string, genre, language string, top int) ([]models.RadioStation, error) {
	if len(countries) == 0 {
		countries = []string{""}
	}
	found := make([][]models.RadioStation, len(countries))
	g, ctx := errgroup.WithContext(ctx)
	g.SetLimit(maxDownloads)
	for i, country := range countries {
		g.Go(func() error {
			q := Query{Country: country, Genre: genre, Language: language}
			for len(found[i]) < top {
				page, err := s.Search(ctx, q)
				if err != nil {
					return err
				}
				found[i] = append(found[i], page.Stations...)
				if page.Next == nil || *page.Next <= q.Offset {
					break
				}
				q.Offset = *page.Next
			}
			found[i] = found[i][:min(top, len(found[i]))]
			return nil
		})
	}
	err := g.Wait()
	return slices.Concat(found...), err
}

// Share stores stations of the catalogue for everyone.
func (s *Service) Share(ctx context.Context, stations []models.RadioStation) error {
	ids := make([]string, len(stations))
	for i, st := range stations {
		ids[i] = st.ID
		if _, err := s.repo.Get(ctx, st.ID); err == nil {
			continue
		} else if !errors.Is(err, persistence.ErrNotFound) {
			return err
		}
		if err := s.repo.SaveBuiltin(ctx, st); err != nil {
			return err
		}
	}
	return s.repo.SetShared(ctx, ids, true)
}

func (s *Service) remember(stations []models.RadioStation) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.seen)+len(stations) > maxSeen {
		clear(s.seen)
	}
	for _, st := range stations {
		s.seen[st.ID] = st
	}
}

// ask returns an answer of the catalogue, from memory when it is recent, or when
// the catalogue does not answer.
func ask[T any](ctx context.Context, s *Service, call string, read func([]byte) (T, error)) (T, error) {
	var none T
	if !s.On() {
		return none, ErrOff
	}
	s.mu.Lock()
	known, ok := s.answers[call]
	s.mu.Unlock()
	if ok && time.Since(known.at) < answerTTL {
		return known.value.(T), nil
	}
	raw, err := s.fetch(ctx, s.url+call, maxAnswerBytes)
	var value T
	if err == nil {
		if value, err = read(raw); err != nil {
			err = fmt.Errorf("invalid answer to %s: %w", call, err)
		}
	}
	if err != nil {
		if ok {
			return known.value.(T), nil
		}
		return none, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.answers) >= maxAnswers {
		clear(s.answers)
	}
	s.answers[call] = answer{value, time.Now()}
	return value, nil
}

// Run refreshes the kept stations at startup and then daily, until ctx is done. A
// failure is tried again an hour later, as the network may not be up at boot.
func (s *Service) Run(ctx context.Context) {
	if s.url == "" {
		return
	}
	ticker := time.NewTicker(retryInterval)
	defer ticker.Stop()
	var last time.Time
	for {
		if s.enabled() && time.Since(last) >= refreshInterval-time.Minute {
			if err := s.Refresh(ctx); err == nil {
				last = time.Now()
			} else if ctx.Err() == nil {
				s.logger.Warn("radio stations not refreshed, keeping them as they are", "url", s.url, "error", err)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// Refresh updates the built-in stations that someone keeps or shares, and removes the
// others. One that left the catalogue stays: it may still play.
func (s *Service) Refresh(ctx context.Context) error {
	// Nothing goes away as long as the catalogue has never answered.
	if _, err := s.Countries(ctx); err != nil {
		return err
	}
	if err := s.repo.PruneBuiltins(ctx); err != nil {
		return err
	}
	stations, err := s.repo.List(ctx)
	if err != nil {
		return err
	}
	var failed error
	for _, old := range stations {
		if !old.Builtin {
			continue
		}
		st, err := s.published(ctx, old.ID)
		if errors.Is(err, persistence.ErrNotFound) {
			continue
		}
		if err != nil {
			failed = err
			continue
		}
		// Older versions let an admin set a logo URL on a built-in: keep it.
		if isHTTPURL(old.CoverArt) {
			st.CoverArt, st.CoverLight = old.CoverArt, false
		}
		if err := s.repo.SaveBuiltin(ctx, st); err != nil {
			return err
		}
	}
	return errors.Join(failed, s.dropOldCovers(ctx))
}

// IsSynced tells whether a cover_art is a logo of the catalogue.
func IsSynced(coverArt string) bool { return strings.HasPrefix(coverArt, syncedPrefix) }

// coverPath is where a logo of the catalogue is cached. The published name of a
// logo changes with the image, so a new logo never hides behind an old file.
func (s *Service) coverPath(id, coverArt string) string {
	return core.RadioCoverPath(s.coversDir, id+"-"+path.Base(coverArt))
}

// Cover returns the cached file of a logo of the catalogue, which it downloads
// the first time.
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

// dropOldCovers removes the logos that were only seen while browsing, long ago.
func (s *Service) dropOldCovers(ctx context.Context) error {
	stations, err := s.repo.List(ctx)
	if err != nil {
		return err
	}
	kept := map[string]bool{}
	for _, st := range stations {
		if IsSynced(st.CoverArt) {
			kept[s.coverPath(st.ID, st.CoverArt)] = true
		}
	}
	files, err := filepath.Glob(core.RadioCoverPath(s.coversDir, "builtin:*-*"))
	if err != nil {
		return err
	}
	for _, file := range files {
		info, err := os.Stat(file)
		if err != nil || kept[file] || time.Since(info.ModTime()) < coverTTL {
			continue
		}
		if err := os.Remove(file); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	return nil
}

// resolve turns the relative path of a cover into a URL. The catalogue may
// only point at its own host: it must not make the server call anything else.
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
	if resp.StatusCode == http.StatusNotFound {
		return nil, fmt.Errorf("GET %s: %w", src, errNotFound)
	}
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
