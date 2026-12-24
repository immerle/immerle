package webui

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"testing/fstest"

	"testing"
)

func TestHandler(t *testing.T) {
	fsys := fstest.MapFS{
		"index.html":          {Data: []byte("<html>app</html>")},
		"_expo/static/app.js": {Data: []byte("console.log(1)")},
	}
	h := handler(fsys)

	cases := []struct {
		name, method, path, accept string
		wantStatus                 int
		wantBody                   string
	}{
		{"root serves index", "GET", "/", "", 200, "<html>app</html>"},
		{"hashed asset served", "GET", "/_expo/static/app.js", "", 200, "console.log(1)"},
		{"unknown nav -> index shell", "GET", "/player", "text/html", 200, "<html>app</html>"},
		{"missing asset -> 404", "GET", "/assets/missing.png", "image/png", 404, ""},
		{"stray api path -> 404 not html", "GET", "/api/v1/bogus", "application/json", 404, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			req := httptest.NewRequest(c.method, c.path, nil)
			if c.accept != "" {
				req.Header.Set("Accept", c.accept)
			}
			rr := httptest.NewRecorder()
			h.ServeHTTP(rr, req)
			if rr.Code != c.wantStatus {
				t.Fatalf("status = %d, want %d", rr.Code, c.wantStatus)
			}
			if c.wantBody != "" && rr.Body.String() != c.wantBody {
				t.Fatalf("body = %q, want %q", rr.Body.String(), c.wantBody)
			}
		})
	}
}

func TestHandlerCompressionAndCaching(t *testing.T) {
	h := handler(fstest.MapFS{
		"index.html":          {Data: []byte("<html>app</html>")},
		"_expo/static/app.js": {Data: []byte("console.log(1)")},
		"sw.js":               {Data: []byte("self")},
	})
	get := func(path string, header ...string) *httptest.ResponseRecorder {
		req := httptest.NewRequest("GET", path, nil)
		for i := 0; i < len(header); i += 2 {
			req.Header.Set(header[i], header[i+1])
		}
		rr := httptest.NewRecorder()
		h.ServeHTTP(rr, req)
		return rr
	}

	rr := get("/_expo/static/app.js", "Accept-Encoding", "br, gzip")
	if rr.Header().Get("Content-Encoding") != "gzip" {
		t.Fatal("bundle not gzipped for a client that accepts it")
	}
	zr, err := gzip.NewReader(rr.Body)
	if err != nil {
		t.Fatal(err)
	}
	if body, _ := io.ReadAll(zr); string(body) != "console.log(1)" {
		t.Fatalf("unzipped body = %q", body)
	}
	if cc := rr.Header().Get("Cache-Control"); cc != "public, max-age=31536000, immutable" {
		t.Fatalf("hashed bundle Cache-Control = %q", cc)
	}

	for _, accept := range []string{"", "gzip;q=0"} {
		if rr := get("/_expo/static/app.js", "Accept-Encoding", accept); rr.Header().Get("Content-Encoding") != "" || rr.Body.String() != "console.log(1)" {
			t.Fatalf("Accept-Encoding %q must get the plain file", accept)
		}
	}

	// A cached shell or service worker would pin users to an old version.
	for _, path := range []string{"/", "/sw.js"} {
		if cc := get(path).Header().Get("Cache-Control"); cc != "no-cache" {
			t.Fatalf("%s Cache-Control = %q, want no-cache", path, cc)
		}
	}
}

// Placeholder-only (no index.html) must 404 so it never shadows the API.
func TestHandlerNoBuild(t *testing.T) {
	h := handler(fstest.MapFS{".gitkeep": {Data: []byte("x")}})
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/", nil))
	if rr.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404", rr.Code)
	}
}
