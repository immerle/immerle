// Package stream serves audio (with range/transcode support) and cover art.
package stream

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"golang.org/x/image/draw"

	"github.com/dhowden/tag"

	"github.com/immerle/immerle/internal/lib/covergen"
	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/persistence"
	"github.com/immerle/immerle/internal/services/charts"
)

// CoverService resolves, resizes and caches cover art.
type CoverService struct {
	catalog   *persistence.CatalogRepo
	coversDir string
	cacheDir  string
	http      *http.Client
	// allowHosts restricts which hosts a remote cover URL may point at (SSRF
	// guard). Matched by exact host or as a dotted suffix.
	allowHosts []string
}

// NewCoverService builds a CoverService. coversDir holds embedded art extracted
// at scan time; resized variants are cached under coversDir/cache. extraHosts
// (e.g. the federation hub's host, for covers on federated playlists) are
// allowed in addition to the built-in provider hosts.
func NewCoverService(catalog *persistence.CatalogRepo, coversDir string, extraHosts ...string) *CoverService {
	c := &CoverService{
		catalog:   catalog,
		coversDir: coversDir,
		cacheDir:  filepath.Join(coversDir, "cache"),
		// scdn.co/spotifycdn.com: Spotify playlist covers (internal/services/spotifyplaylists),
		// fetched here server-side so clients never call Spotify themselves.
		allowHosts: append([]string{"dzcdn.net", "scdn.co", "spotifycdn.com", "cdn.immerle.com"}, extraHosts...),
	}
	// Re-validate every redirect hop against the host allowlist: the initial URL
	// check is not enough, since an allowlisted host could redirect to a private
	// or metadata address (SSRF).
	c.http = &http.Client{
		Timeout: 20 * time.Second,
		CheckRedirect: func(req *http.Request, _ []*http.Request) error {
			if !c.allowedURL(req.URL) {
				return fmt.Errorf("cover: refusing redirect to disallowed host %q", req.URL.Hostname())
			}
			return nil
		},
	}
	return c
}

// allowedURL reports whether u is an http(s) URL pointing at an allowlisted host.
func (c *CoverService) allowedURL(u *url.URL) bool {
	return (u.Scheme == "http" || u.Scheme == "https") && c.hostAllowed(u.Hostname())
}

// ErrNoCover indicates no cover art could be resolved for an id.
var ErrNoCover = errors.New("no cover art")

// maxCoverSize caps the requested size: covers are public, and the resized image
// is allocated in memory. Generated covers are 1000px, the UI asks for less.
const maxCoverSize = 1200

// maxGeneratorCacheFiles caps the cached generator covers: their text is free, so
// anyone could otherwise fill the disk. Past it they are rendered on each request.
const maxGeneratorCacheFiles = 2000

// Get returns cover art bytes (optionally resized to a square of `size` px) and a
// content type. size <= 0 returns the original. locale only matters for a
// generator cover (models.IsGeneratorCoverID) — its title/subTitle i18n keys
// are resolved in that locale; ignored (and excluded from the cache key) for
// every other kind of id.
func (c *CoverService) Get(ctx context.Context, id string, size int, locale string) ([]byte, string, error) {
	if id == "" {
		return nil, "", ErrNoCover
	}
	size = min(size, maxCoverSize)
	cacheLocale := ""
	if models.IsGeneratorCoverID(id) {
		cacheLocale = charts.NormalizeLocale(locale)
	}

	if size > 0 {
		if cached, err := os.ReadFile(c.cachePath(id, cacheLocale, size)); err == nil {
			return cached, "image/jpeg", nil
		}
	}

	raw, err := c.resolveOriginal(ctx, id, cacheLocale)
	if err != nil {
		return nil, "", err
	}

	if size <= 0 {
		return raw, http.DetectContentType(raw), nil
	}

	resized, err := resizeSquareJPEG(raw, size)
	if err != nil {
		// Fall back to the original if decoding/resizing fails.
		return raw, http.DetectContentType(raw), nil
	}
	if !models.IsGeneratorCoverID(id) || c.generatorCacheHasRoom() {
		_ = os.MkdirAll(c.cacheDir, 0o755)
		_ = os.WriteFile(c.cachePath(id, cacheLocale, size), resized, 0o644)
	}
	return resized, "image/jpeg", nil
}

// resolveOriginal finds the source image bytes for an id, which may reference an
// album/track cover file, embedded/sidecar art, a remote provider image URL, or
// (locale already normalized by Get) a dynamically-generated chart cover.
func (c *CoverService) resolveOriginal(ctx context.Context, id, locale string) ([]byte, error) {
	// Generator cover: built on the fly from its own query params, cached by
	// (params, locale).
	if vals, ok := models.DecodeGeneratorCoverID(id); ok {
		return c.generatorCover(ctx, vals, locale)
	}

	// Remote provider image (e.g. a Deezer CDN cover/avatar).
	if models.IsRemoteCoverID(id) {
		return c.fetchRemoteCover(ctx, id)
	}

	// Direct cover file written at scan time (keyed by album id).
	if p, ok := c.coverFile(id); ok {
		if data, err := os.ReadFile(p); err == nil {
			return data, nil
		}
	}

	// Try as a track id: embedded art, then a sidecar image in its directory.
	if t, err := c.catalog.GetTrack(ctx, id); err == nil {
		if data, err := embeddedPicture(t.Path); err == nil {
			return data, nil
		}
		if data, err := sidecarCover(t.Path); err == nil {
			return data, nil
		}
		// Track may point at an album cover.
		if t.CoverArt != "" && t.CoverArt != id {
			if p, ok := c.coverFile(t.CoverArt); ok {
				if data, err := os.ReadFile(p); err == nil {
					return data, nil
				}
			}
		}
	}

	// Try as an album id: a sidecar image in the album folder, else embedded art
	// from one of its tracks.
	if tracks, err := c.catalog.ListTracksByAlbum(ctx, id); err == nil && len(tracks) > 0 {
		if data, err := sidecarCover(tracks[0].Path); err == nil {
			return data, nil
		}
		for _, t := range tracks {
			if data, err := embeddedPicture(t.Path); err == nil {
				return data, nil
			}
		}
	}

	return nil, ErrNoCover
}

// sidecarCoverNames are the conventional cover-image filenames (without
// extension) looked up next to audio files, in priority order.
var sidecarCoverNames = []string{"cover", "folder", "front", "albumart", "album", "thumb"}

var sidecarCoverExts = []string{".jpg", ".jpeg", ".png", ".webp", ".gif"}

// sidecarCover finds a cover image stored as a separate file in the directory of
// the given audio file (and its parent, for disc-subfolder layouts).
func sidecarCover(audioPath string) ([]byte, error) {
	if audioPath == "" {
		return nil, ErrNoCover
	}
	dir := filepath.Dir(audioPath)
	dirs := []string{dir}
	if parent := filepath.Dir(dir); parent != dir {
		dirs = append(dirs, parent)
	}
	for _, d := range dirs {
		if data, err := findSidecar(d); err == nil {
			return data, nil
		}
	}
	return nil, ErrNoCover
}

func findSidecar(dir string) ([]byte, error) {
	// Exact conventional names first.
	for _, name := range sidecarCoverNames {
		for _, ext := range sidecarCoverExts {
			p := filepath.Join(dir, name+ext)
			if data, err := os.ReadFile(p); err == nil && looksLikeImageBytes(data) {
				return data, nil
			}
		}
	}
	// Fallback: any image file in the directory (case-insensitive scan).
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, ErrNoCover
	}
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		ext := strings.ToLower(filepath.Ext(e.Name()))
		for _, want := range sidecarCoverExts {
			if ext == want {
				if data, err := os.ReadFile(filepath.Join(dir, e.Name())); err == nil && looksLikeImageBytes(data) {
					return data, nil
				}
			}
		}
	}
	return nil, ErrNoCover
}

func looksLikeImageBytes(data []byte) bool {
	return strings.HasPrefix(http.DetectContentType(data), "image/")
}

// coverFile resolves a stored cover filename under coversDir, rejecting any id
// that would escape the directory (path traversal). Cover files are flat, keyed
// by album id, so the result must sit directly inside coversDir.
func (c *CoverService) coverFile(name string) (string, bool) {
	p := filepath.Join(c.coversDir, name)
	if filepath.Dir(p) != filepath.Clean(c.coversDir) {
		return "", false
	}
	return p, true
}

func (c *CoverService) cachePath(id, locale string, size int) string {
	key := sanitizeID(id)
	if locale != "" {
		key += "_" + sanitizeID(locale)
	}
	return filepath.Join(c.cacheDir, key+"_"+strconv.Itoa(size)+".jpg")
}

// generatorCover generates (or reads back from cache) a cover for a
// generator id's builder params in locale — the raw, un-resized PNG. Get's
// own resize cache handles the resized/thumbnail variants on top of this.
// title/subTitle are resolved as i18n keys (see charts.ResolveLabel); an
// unrecognized value is used as literal text instead.
func (c *CoverService) generatorCover(ctx context.Context, vals url.Values, locale string) ([]byte, error) {
	cache := filepath.Join(c.cacheDir, "generator_"+sanitizeID(vals.Encode())+"_"+sanitizeID(charts.NormalizeLocale(locale))+".png")
	if data, err := os.ReadFile(cache); err == nil {
		return data, nil
	}

	title := charts.ResolveLabel(vals.Get("title"), locale)
	subtitle := ""
	if sub := vals.Get("subTitle"); sub != "" {
		subtitle = charts.ResolveLabel(sub, locale)
	}
	angle, _ := strconv.ParseFloat(vals.Get("angle"), 64)
	data, err := covergen.Render(ctx, covergen.Spec{
		Color: vals.Get("color"), Color2: vals.Get("color2"), Angle: angle,
		Icon: vals.Get("icon"), Text: title, Subtitle: subtitle, TextColor: "#ffffff", FontSize: 0.13,
	}, nil)
	if err != nil {
		return nil, err
	}
	if c.generatorCacheHasRoom() {
		_ = os.MkdirAll(c.cacheDir, 0o755)
		_ = os.WriteFile(cache, data, 0o644)
	}
	return data, nil
}

// generatorCacheHasRoom reports whether another generator cover may be cached.
// Both the originals and their resized variants are named "generator_...".
func (c *CoverService) generatorCacheHasRoom() bool {
	files, _ := filepath.Glob(filepath.Join(c.cacheDir, "generator_*"))
	return len(files) < maxGeneratorCacheFiles
}

// sanitizeID makes an id safe for use as a cache filename.
func sanitizeID(id string) string {
	return strings.NewReplacer(":", "_", "/", "_", "\\", "_").Replace(id)
}

// fetchRemoteCover downloads a provider image URL (host-allowlisted to prevent
// SSRF) and caches the original under the cover cache.
func (c *CoverService) fetchRemoteCover(ctx context.Context, id string) ([]byte, error) {
	imageURL, ok := models.DecodeRemoteCoverID(id)
	if !ok {
		return nil, ErrNoCover
	}
	u, err := url.Parse(imageURL)
	if err != nil || !c.allowedURL(u) {
		return nil, ErrNoCover
	}

	cache := filepath.Join(c.cacheDir, "remote_"+sanitizeID(strings.TrimPrefix(id, models.RemoteCoverPrefix)))
	if data, err := os.ReadFile(cache); err == nil {
		return data, nil
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, imageURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return nil, ErrNoCover
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 12<<20))
	if err != nil || !looksLikeImageBytes(data) {
		return nil, ErrNoCover
	}
	_ = os.MkdirAll(c.cacheDir, 0o755)
	_ = os.WriteFile(cache, data, 0o644)
	return data, nil
}

// remoteCacheName matches the cached files of a remote cover: the original
// ("remote_<b64>") and its resized variants ("rcov_<b64>_<size>.jpg"; remote
// covers have no locale). The base64url payload may itself contain "_", so the
// size suffix is anchored at the end.
var remoteCacheName = regexp.MustCompile(`^(?:remote_(.+)|rcov_(.+)_\d+\.jpg)$`)

// PruneRemote deletes the cached files of remote covers last written before
// cutoff for which prune(coverID) is true, returning how many files went.
// Covers are cached on first view and otherwise never expire, so callers that
// mint short-lived remote covers (e.g. Spotify search results) sweep them here.
func (c *CoverService) PruneRemote(cutoff time.Time, prune func(coverID string) bool) int {
	entries, err := os.ReadDir(c.cacheDir)
	if err != nil {
		return 0
	}
	removed := 0
	for _, e := range entries {
		m := remoteCacheName.FindStringSubmatch(e.Name())
		if m == nil {
			continue
		}
		info, err := e.Info()
		if err != nil || !info.ModTime().Before(cutoff) || !prune(models.RemoteCoverPrefix+m[1]+m[2]) {
			continue
		}
		if os.Remove(filepath.Join(c.cacheDir, e.Name())) == nil {
			removed++
		}
	}
	return removed
}

func (c *CoverService) hostAllowed(host string) bool {
	host = strings.ToLower(host)
	for _, allowed := range c.allowHosts {
		if host == allowed || strings.HasSuffix(host, "."+allowed) {
			return true
		}
	}
	return false
}

// embeddedPicture extracts embedded cover art from an audio file.
func embeddedPicture(path string) ([]byte, error) {
	if path == "" {
		return nil, ErrNoCover
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer func() { _ = f.Close() }()
	m, err := tag.ReadFrom(f)
	if err != nil {
		return nil, err
	}
	if pic := m.Picture(); pic != nil && len(pic.Data) > 0 {
		return pic.Data, nil
	}
	return nil, ErrNoCover
}

// resizeSquareJPEG decodes raw, scales it to fit within size×size preserving
// aspect ratio, and re-encodes as JPEG.
func resizeSquareJPEG(raw []byte, size int) ([]byte, error) {
	src, err := covergen.DecodeImage(raw)
	if err != nil {
		return nil, err
	}
	b := src.Bounds()
	w, h := b.Dx(), b.Dy()
	if w == 0 || h == 0 {
		return nil, errors.New("empty image")
	}
	// Scale so the larger dimension becomes `size`.
	nw, nh := size, size
	if w > h {
		nh = h * size / w
	} else {
		nw = w * size / h
	}
	dst := image.NewRGBA(image.Rect(0, 0, nw, nh))
	draw.CatmullRom.Scale(dst, dst.Bounds(), src, b, draw.Over, nil)

	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, dst, &jpeg.Options{Quality: 85}); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}
