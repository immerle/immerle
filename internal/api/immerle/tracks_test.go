package immerle

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	chi "github.com/go-chi/chi/v5"

	"github.com/immerle/immerle/internal/core"
	"github.com/immerle/immerle/internal/persistence"
	"github.com/immerle/immerle/internal/services/scanner"
	"github.com/immerle/immerle/internal/testutil"
)

// newAdminTracksEnv builds a server with an admin + a non-admin ("bob") and a
// real covers dir, for the admin track-management endpoints. seedTrack,
// doMultipart and login are shared with the local-uploads tests.
func newAdminTracksEnv(t *testing.T) (*httptest.Server, *persistence.Store, string) {
	t.Helper()
	store := testutil.NewStore(t)
	ctx := context.Background()
	auth, _ := core.NewAuthService(store.Users, store.APITokens, store.Devices, "secret")
	if _, err := auth.CreateUser(ctx, "admin", "adminpw", "", "", true); err != nil {
		t.Fatal(err)
	}
	if _, err := auth.CreateUser(ctx, "bob", "bobpw", "", "", false); err != nil {
		t.Fatal(err)
	}
	coversDir := t.TempDir()
	h := NewHandler(Deps{
		Services: core.NewServices(store, core.ServiceOptions{Auth: auth, Logger: testutil.NewLogger()}),
		Auth:     auth, Users: store.Users, Catalog: store.Catalog,
		CoversDir: coversDir, Logger: testutil.NewLogger(),
	})
	mux := chi.NewRouter()
	h.Register(mux)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv, store, coversDir
}

func TestAdminTracksRequiresAdmin(t *testing.T) {
	srv, _, _ := newAdminTracksEnv(t)
	bob := login(t, srv, "bob")
	if status := doStatus(t, srv, http.MethodGet, "/admin/tracks", bob, nil); status != http.StatusForbidden {
		t.Fatalf("non-admin should get 403, got %d", status)
	}
}

func TestAdminTracksListEditCoverDelete(t *testing.T) {
	srv, store, coversDir := newAdminTracksEnv(t)
	ctx := context.Background()
	admin := login(t, srv, "admin")

	// A scanned track not uploaded by anyone — admin manages it anyway.
	id := seedTrack(t, store, "One More Time", "")
	tr, _ := store.Catalog.GetTrack(ctx, id)
	if err := os.WriteFile(tr.Path, []byte("audio"), 0o644); err != nil {
		t.Fatal(err)
	}

	status, body := doMap(t, srv, http.MethodGet, "/admin/tracks", admin, nil)
	if status != http.StatusOK || body["total"].(float64) != 1 {
		t.Fatalf("list failed: %d %+v", status, body)
	}

	if _, miss := doMap(t, srv, http.MethodGet, "/admin/tracks?query=zzz", admin, nil); miss["total"].(float64) != 0 {
		t.Fatalf("expected no search hits, got %v", miss["total"])
	}

	status, body = doMap(t, srv, http.MethodPatch, "/admin/tracks/"+id, admin, map[string]any{"title": "Aerodynamic", "year": 2001})
	if status != http.StatusOK || body["title"] != "Aerodynamic" {
		t.Fatalf("edit failed: %d %+v", status, body)
	}

	png := []byte("\x89PNG\r\n\x1a\n" + "rest-of-image-bytes")
	resp := doMultipart(t, srv, http.MethodPut, "/admin/tracks/"+id+"/cover", admin, "cover.png", png)
	var view map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&view)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("cover upload status %d", resp.StatusCode)
	}
	coverID, _ := view["coverArt"].(string)
	if coverID == "" || coverID == id {
		t.Fatalf("coverArt should be a fresh id, got %q", coverID)
	}
	if _, err := os.Stat(coverPath(coversDir, coverID)); err != nil {
		t.Fatalf("cover file not written: %v", err)
	}

	// Delete removes the row and the file.
	if status := doStatus(t, srv, http.MethodDelete, "/admin/tracks/"+id, admin, nil); status != http.StatusNoContent {
		t.Fatalf("delete status %d", status)
	}
	if _, err := os.Stat(tr.Path); !os.IsNotExist(err) {
		t.Fatalf("file should be deleted, stat err = %v", err)
	}
	if _, err := store.Catalog.GetTrack(ctx, id); err != persistence.ErrNotFound {
		t.Fatalf("track should be gone, got %v", err)
	}
}

// Editing a real file writes the tags into it, re-links artist/album, and a
// later rescan keeps the edit (the file now says the same thing).
func TestAdminTrackEditWritesTagsAndSurvivesRescan(t *testing.T) {
	if !testutil.FFmpegAvailable() {
		t.Skip("ffmpeg not available")
	}
	srv, store, coversDir := newAdminTracksEnv(t)
	ctx := context.Background()
	admin := login(t, srv, "admin")

	root := t.TempDir()
	path := filepath.Join(root, "song.mp3")
	testutil.GenerateAudio(t, path, testutil.AudioTags{Title: "Old", Artist: "Old Artist", Album: "Old Album", Track: 1})
	scan := scanner.New(store.Catalog, store.Genres, scanner.NewExtractor("ffprobe"), coversDir, testutil.NewLogger())
	id, err := scan.IngestFile(ctx, path)
	if err != nil {
		t.Fatal(err)
	}

	status, body := doMap(t, srv, http.MethodPatch, "/admin/tracks/"+id, admin, map[string]any{
		"title": "New", "artist": "New Artist", "album": "New Album", "albumArtist": "Various Artists", "year": 2020, "discNo": 2,
	})
	if status != http.StatusOK || body["tagsWritable"] != true || body["album"] != "New Album" || body["albumArtist"] != "Various Artists" {
		t.Fatalf("edit failed: %d %+v", status, body)
	}
	md, err := scanner.NewExtractor("ffprobe").Extract(ctx, path)
	if err != nil || md.Title != "New" || md.Artist != "New Artist" || md.AlbumArtist != "Various Artists" || md.Year != 2020 || md.DiscNo != 2 {
		t.Fatalf("file tags not written: %v %+v", err, md)
	}
	if _, err := scan.ScanPaths(ctx, []string{root}); err != nil {
		t.Fatal(err)
	}
	got, _ := store.Catalog.GetTrack(ctx, id)
	if got.Title != "New" || got.ArtistName != "New Artist" || got.AlbumName != "New Album" {
		t.Fatalf("rescan reverted the edit: %+v", got)
	}
	if artists, albums, _, _ := store.Catalog.Stats(ctx); albums != 1 || artists != 2 {
		t.Fatalf("old album/artist not pruned: %d artists, %d albums", artists, albums)
	}
}

// A file Immerle can't rewrite still gets the edit in the catalog, and the
// response says the file was left alone.
func TestAdminTrackEditUnwritableFileSavesInCatalog(t *testing.T) {
	srv, store, _ := newAdminTracksEnv(t)
	ctx := context.Background()
	admin := login(t, srv, "admin")
	id := seedTrack(t, store, "One More Time", "")
	tr, _ := store.Catalog.GetTrack(ctx, id)
	if os.Geteuid() == 0 {
		t.Skip("root ignores file permissions")
	}
	if err := os.WriteFile(tr.Path, []byte("audio"), 0o444); err != nil {
		t.Fatal(err)
	}

	status, body := doMap(t, srv, http.MethodPatch, "/admin/tracks/"+id, admin, map[string]any{"artist": "Daft Punk", "album": "Discovery"})
	if status != http.StatusOK || body["tagsWritable"] != false || body["tagsReadOnlyReason"] != scanner.TagsReadOnly {
		t.Fatalf("expected a catalog-only edit flagged read_only: %d %+v", status, body)
	}
	if b, _ := os.ReadFile(tr.Path); string(b) != "audio" {
		t.Fatal("read-only file was modified")
	}
	got, _ := store.Catalog.GetTrack(ctx, id)
	if got.ArtistName != "Daft Punk" || got.AlbumName != "Discovery" {
		t.Fatalf("catalog not re-linked: %+v", got)
	}

	_ = os.Remove(tr.Path)
	if _, body := doMap(t, srv, http.MethodPatch, "/admin/tracks/"+id, admin, map[string]any{"title": "x"}); body["tagsReadOnlyReason"] != scanner.TagsMissing {
		t.Fatalf("missing file should be reported, got %+v", body)
	}
}

func TestAdminTrackEditValidation(t *testing.T) {
	srv, store, _ := newAdminTracksEnv(t)
	admin := login(t, srv, "admin")
	id := seedTrack(t, store, "One More Time", "")
	long := string(make([]byte, 600))
	for _, body := range []map[string]any{
		{"title": ""},
		{"artist": "  "},
		{"album": "a\tb"},
		{"title": long},
		{"year": 10000},
		{"trackNo": -1},
		{"discNo": 1000},
	} {
		if status := doStatus(t, srv, http.MethodPatch, "/admin/tracks/"+id, admin, body); status != http.StatusBadRequest {
			t.Errorf("%v: status %d, want 400", body, status)
		}
	}
}
