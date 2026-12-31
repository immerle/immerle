// Package webui embeds the exported web app (expo export --platform web ->
// ui/dist) and serves it from the Go binary.
package webui

import (
	"bytes"
	"compress/gzip"
	"embed"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strings"
	"sync"
)

// all: is required — the export puts hashed assets under _expo/, and plain
// //go:embed skips paths whose name starts with "_" or ".".
//
//go:embed all:dist
var dist embed.FS

// Handler serves the embedded web app. Static files are served as-is; unknown
// paths fall back to index.html for client-side (expo-router) navigation.
// When no real build is embedded (placeholder only), it returns 404 so it never
// shadows the API.
func Handler() http.Handler {
	sub, err := fs.Sub(dist, "dist")
	if err != nil {
		return http.NotFoundHandler()
	}
	return handler(sub)
}

func handler(sub fs.FS) http.Handler {
	index, err := fs.ReadFile(sub, "index.html")
	if err != nil {
		return http.NotFoundHandler() // not built in
	}
	files := http.FileServer(http.FS(sub))
	compressed := &gzipCache{fsys: sub}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(r.URL.Path, "/")
		if p != "" {
			if info, err := fs.Stat(sub, p); err == nil {
				w.Header().Set("Cache-Control", cacheControl(p))
				if !info.IsDir() && compressible(p) {
					w.Header().Add("Vary", "Accept-Encoding")
					if acceptsGzip(r) && compressed.serve(w, r, p) {
						return
					}
				}
				files.ServeHTTP(w, r)
				return
			}
		}
		// ponytail: serve the SPA shell for HTML navigations; everything else
		// (missing asset, stray API path) stays a 404 instead of returning HTML.
		if p == "" || (r.Method == http.MethodGet && strings.Contains(r.Header.Get("Accept"), "text/html")) {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			// Always revalidated: it names the hashed bundle of the current version.
			w.Header().Set("Cache-Control", "no-cache")
			_, _ = w.Write(index)
			return
		}
		http.NotFound(w, r)
	})
}

// cacheControl lets browsers keep content-hashed files forever, and makes them
// revalidate everything else (service worker, manifest, icons).
func cacheControl(p string) string {
	if strings.HasPrefix(p, "_expo/static/") || strings.HasPrefix(p, "assets/") {
		return "public, max-age=31536000, immutable"
	}
	return "no-cache"
}

// compressible reports whether gzip is worth it: images and woff2 fonts are
// already compressed.
func compressible(p string) bool {
	switch path.Ext(p) {
	case ".js", ".css", ".json", ".svg", ".ttf", ".map":
		return true
	}
	return false
}

func acceptsGzip(r *http.Request) bool {
	for _, enc := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		name, params, _ := strings.Cut(strings.TrimSpace(enc), ";")
		if strings.TrimSpace(name) == "gzip" {
			return strings.ReplaceAll(params, " ", "") != "q=0"
		}
	}
	return false
}

// gzipCache compresses each embedded file once, on first request: the files
// never change while the process runs.
type gzipCache struct {
	fsys  fs.FS
	files sync.Map // path -> func() []byte
}

// serve writes the gzipped file and reports whether it did. It leaves range
// requests to the plain file server, whose offsets are uncompressed.
func (c *gzipCache) serve(w http.ResponseWriter, r *http.Request, p string) bool {
	if r.Header.Get("Range") != "" {
		return false
	}
	load, _ := c.files.LoadOrStore(p, sync.OnceValue(func() []byte { return gzipFile(c.fsys, p) }))
	body := load.(func() []byte)()
	if body == nil {
		return false
	}
	if ct := mime.TypeByExtension(path.Ext(p)); ct != "" {
		w.Header().Set("Content-Type", ct)
	}
	w.Header().Set("Content-Encoding", "gzip")
	if r.Method != http.MethodHead {
		_, _ = w.Write(body)
	}
	return true
}

func gzipFile(fsys fs.FS, p string) []byte {
	raw, err := fs.ReadFile(fsys, p)
	if err != nil {
		return nil
	}
	var buf bytes.Buffer
	zw := gzip.NewWriter(&buf)
	if _, err := zw.Write(raw); err != nil {
		return nil
	}
	if err := zw.Close(); err != nil {
		return nil
	}
	return buf.Bytes()
}
