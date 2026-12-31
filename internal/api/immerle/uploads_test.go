package immerle

import (
	"bytes"
	"context"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	chi "github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/immerle/immerle/internal/core"
	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/persistence"
	"github.com/immerle/immerle/internal/services/scanner"
	"github.com/immerle/immerle/internal/testutil"
)

// seedTrack inserts a track owned by ownerID (empty = not uploaded).
func seedTrack(t *testing.T, store *persistence.Store, title, ownerID string) string {
	t.Helper()
	ctx := context.Background()
	artistID, _ := store.Catalog.UpsertArtist(ctx, models.Artist{ID: uuid.NewString(), Name: "A", CreatedAt: time.Now()})
	albumID, _ := store.Catalog.UpsertAlbum(ctx, models.Album{ID: uuid.NewString(), Name: "Al", ArtistID: artistID, CreatedAt: time.Now()})
	id, err := store.Catalog.UpsertTrack(ctx, models.Track{
		ID: uuid.NewString(), Title: title, AlbumID: albumID, ArtistID: artistID,
		Path: filepath.Join(t.TempDir(), uuid.NewString()+".mp3"), Duration: 100, CreatedAt: time.Now(), UpdatedAt: time.Now(),
	})
	if err != nil {
		t.Fatal(err)
	}
	if ownerID != "" {
		if err := store.Catalog.SetTrackOwner(ctx, id, ownerID); err != nil {
			t.Fatal(err)
		}
	}
	return id
}

func newLibraryServer(t *testing.T) (*httptest.Server, *persistence.Store, *core.AuthService, string) {
	t.Helper()
	store := testutil.NewStore(t)
	ctx := context.Background()
	auth, _ := core.NewAuthService(store.Users, store.APITokens, store.Devices, "secret")
	for _, u := range []string{"alice", "bob"} {
		if _, err := auth.CreateUser(ctx, u, u+"pw", "", "", false); err != nil {
			t.Fatal(err)
		}
	}
	coversDir := t.TempDir()
	scan := scanner.New(store.Catalog, store.Genres, scanner.NewExtractor("ffprobe"), coversDir, testutil.NewLogger())
	h := NewHandler(Deps{
		Services: core.NewServices(store, core.ServiceOptions{Auth: auth, Logger: testutil.NewLogger()}),
		Auth:     auth, Users: store.Users, Catalog: store.Catalog,
		Scanner: scan, UploadsDir: t.TempDir(), CoversDir: coversDir, Logger: testutil.NewLogger(),
	})
	mux := chi.NewRouter()
	h.Register(mux)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv, store, auth, coversDir
}

// doMultipart posts a single multipart file field "file".
func doMultipart(t *testing.T, srv *httptest.Server, method, path, token, filename string, content []byte) *http.Response {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, err := mw.CreateFormFile("file", filename)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = fw.Write(content)
	_ = mw.Close()
	req, err := http.NewRequest(method, srv.URL+apiBase+path, &buf)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	return resp
}

func TestLocalSongsIsolatedPerUser(t *testing.T) {
	srv, store, _, _ := newLibraryServer(t)
	alice := login(t, srv, "alice")
	bob := login(t, srv, "bob")
	aliceID, _ := store.Users.GetByUsername(context.Background(), "alice")
	bobID, _ := store.Users.GetByUsername(context.Background(), "bob")

	seedTrack(t, store, "alice song", aliceID.ID)
	seedTrack(t, store, "bob song", bobID.ID)
	seedTrack(t, store, "scanned", "") // not uploaded by anyone

	status, body := doMap(t, srv, http.MethodGet, "/library/local", alice, nil)
	if status != http.StatusOK {
		t.Fatalf("local list status %d: %+v", status, body)
	}
	songs, _ := body["songs"].([]any)
	if len(songs) != 1 {
		t.Fatalf("alice should see 1 local song, got %d: %+v", len(songs), body)
	}
	if s := songs[0].(map[string]any); s["title"] != "alice song" {
		t.Fatalf("unexpected song: %+v", s)
	}

	// bob sees only his.
	_, bbody := doMap(t, srv, http.MethodGet, "/library/local", bob, nil)
	bsongs, _ := bbody["songs"].([]any)
	if len(bsongs) != 1 || bsongs[0].(map[string]any)["title"] != "bob song" {
		t.Fatalf("bob local list wrong: %+v", bbody)
	}
}

func TestRenameTrackOwnerOnly(t *testing.T) {
	srv, store, _, _ := newLibraryServer(t)
	alice := login(t, srv, "alice")
	bob := login(t, srv, "bob")
	aliceID, _ := store.Users.GetByUsername(context.Background(), "alice")
	id := seedTrack(t, store, "old", aliceID.ID)

	status, body := doMap(t, srv, http.MethodPatch, "/library/tracks/"+id, alice, map[string]any{"title": "new name"})
	if status != http.StatusOK || body["title"] != "new name" {
		t.Fatalf("rename failed: status %d %+v", status, body)
	}

	// Non-owner is forbidden.
	if status, _ := doMap(t, srv, http.MethodPatch, "/library/tracks/"+id, bob, map[string]any{"title": "hijack"}); status != http.StatusForbidden {
		t.Fatalf("expected 403 for non-owner, got %d", status)
	}
	// Empty title rejected.
	if status, _ := doMap(t, srv, http.MethodPatch, "/library/tracks/"+id, alice, map[string]any{"title": "  "}); status != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty title, got %d", status)
	}
	// Missing track.
	if status, _ := doMap(t, srv, http.MethodPatch, "/library/tracks/nope", alice, map[string]any{"title": "x"}); status != http.StatusNotFound {
		t.Fatalf("expected 404 for missing track, got %d", status)
	}
}

func TestSetTrackCover(t *testing.T) {
	srv, store, _, coversDir := newLibraryServer(t)
	alice := login(t, srv, "alice")
	aliceID, _ := store.Users.GetByUsername(context.Background(), "alice")
	id := seedTrack(t, store, "song", aliceID.ID)

	png := []byte("\x89PNG\r\n\x1a\n" + "rest-of-image-bytes")
	resp := doMultipart(t, srv, http.MethodPut, "/library/tracks/"+id+"/cover", alice, "cover.png", png)
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("cover upload status %d", resp.StatusCode)
	}
	var view map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&view)
	coverID, _ := view["coverArt"].(string)
	if coverID == "" || coverID == id {
		t.Fatalf("coverArt should be a fresh id, got %q", coverID)
	}
	// The cover file was written under coversDir keyed by the new id.
	if _, err := os.Stat(filepath.Join(coversDir, coverID)); err != nil {
		t.Fatalf("cover file not written: %v", err)
	}
	// DB reflects the new cover.
	tr, _ := store.Catalog.GetTrack(context.Background(), id)
	if tr.CoverArt != coverID {
		t.Fatalf("track cover_art not updated: %q", tr.CoverArt)
	}

	// Non-image rejected.
	bad := doMultipart(t, srv, http.MethodPut, "/library/tracks/"+id+"/cover", alice, "x.png", []byte("not an image"))
	bad.Body.Close()
	if bad.StatusCode != http.StatusUnsupportedMediaType {
		t.Fatalf("expected 415 for non-image, got %d", bad.StatusCode)
	}
}

func TestDeleteTrackOwnerOnly(t *testing.T) {
	srv, store, _, _ := newLibraryServer(t)
	ctx := context.Background()
	alice := login(t, srv, "alice")
	bob := login(t, srv, "bob")
	aliceID, _ := store.Users.GetByUsername(ctx, "alice")
	id := seedTrack(t, store, "song", aliceID.ID)

	// Drop an audio file on disk that the delete should remove.
	tr, _ := store.Catalog.GetTrack(ctx, id)
	if err := os.WriteFile(tr.Path, []byte("audio"), 0o644); err != nil {
		t.Skip("cannot write temp audio file: " + err.Error())
	}

	// Non-owner cannot delete.
	resp := do(t, srv, http.MethodDelete, "/library/tracks/"+id, bob, nil)
	resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for non-owner delete, got %d", resp.StatusCode)
	}

	// Owner deletes: 204, row gone, file removed.
	resp = do(t, srv, http.MethodDelete, "/library/tracks/"+id, alice, nil)
	resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("expected 204 on delete, got %d", resp.StatusCode)
	}
	if _, err := store.Catalog.GetTrack(ctx, id); err == nil {
		t.Fatalf("track row should be gone")
	}
	if _, err := os.Stat(tr.Path); !os.IsNotExist(err) {
		t.Fatalf("audio file should be removed, stat err=%v", err)
	}
	// Already gone -> 404.
	resp = do(t, srv, http.MethodDelete, "/library/tracks/"+id, alice, nil)
	resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("expected 404 deleting missing track, got %d", resp.StatusCode)
	}
}

func TestUploadValidation(t *testing.T) {
	srv, _, _, _ := newLibraryServer(t)
	alice := login(t, srv, "alice")

	// Non-audio extension is rejected before any ingest.
	resp := doMultipart(t, srv, http.MethodPost, "/library/uploads", alice, "notes.txt", []byte("hello"))
	resp.Body.Close()
	if resp.StatusCode != http.StatusUnsupportedMediaType {
		t.Fatalf("expected 415 for non-audio, got %d", resp.StatusCode)
	}
}

func TestSafeRelDir(t *testing.T) {
	cases := map[string]string{
		"":                                "",
		"song.mp3":                        "",
		"Music/Artist/Album/01 Intro.mp3": filepath.Join("Music", "Artist", "Album"),
		`iTunes\Artist\Album\01.m4a`:      filepath.Join("iTunes", "Artist", "Album"),
		"../../etc/passwd.mp3":            "etc",
		"/abs/dir/x.mp3":                  filepath.Join("abs", "dir"),
		"a/../../../b/x.mp3":              "b",
		"./a/./b//x.mp3":                  filepath.Join("a", "b"),
		"..":                              "",
	}
	for in, want := range cases {
		if got := safeRelDir(in); got != want {
			t.Errorf("safeRelDir(%q) = %q, want %q", in, got, want)
		}
	}
}

// uploadAt posts an audio file with the folder-upload "path" field.
func uploadAt(t *testing.T, srv *httptest.Server, token, relPath string, content []byte) *http.Response {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	_ = mw.WriteField("path", relPath)
	fw, _ := mw.CreateFormFile("file", filepath.Base(relPath))
	_, _ = fw.Write(content)
	_ = mw.Close()
	req, _ := http.NewRequest(http.MethodPost, srv.URL+apiBase+"/library/uploads", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	return resp
}

func TestFolderUploadKeepsLayoutAndSkipsDuplicates(t *testing.T) {
	srv, store, _, _ := newLibraryServer(t)
	alice := login(t, srv, "alice")
	src := filepath.Join(t.TempDir(), "a.mp3")
	testutil.GenerateAudio(t, src, testutil.AudioTags{Title: "Intro", Artist: "Art", Album: "Alb", Track: 1})
	data, err := os.ReadFile(src)
	if err != nil {
		t.Fatal(err)
	}

	resp := uploadAt(t, srv, alice, "../../Music/Art/Alb/01 Intro.mp3", data)
	var song songView
	_ = json.NewDecoder(resp.Body).Decode(&song)
	resp.Body.Close()
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("first upload: got %d", resp.StatusCode)
	}
	tr, err := store.Catalog.GetTrack(context.Background(), song.ID)
	if err != nil {
		t.Fatal(err)
	}
	if want := filepath.Join("Music", "Art", "Alb", "01 Intro.mp3"); !strings.HasSuffix(tr.Path, string(filepath.Separator)+want) {
		t.Fatalf("path %q should end with %q (traversal stripped, layout kept)", tr.Path, want)
	}

	// Same bytes again (even under another folder) is a duplicate, not a new track.
	resp = uploadAt(t, srv, alice, "Other/01 Intro.mp3", data)
	var body errorResponse
	_ = json.NewDecoder(resp.Body).Decode(&body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusConflict || body.Error.Code != "duplicate" || body.Error.Params["trackId"] != song.ID {
		t.Fatalf("duplicate upload: got %d %+v", resp.StatusCode, body.Error)
	}
	if entries, _ := os.ReadDir(filepath.Join(filepath.Dir(tr.Path), "..", "..", "..", "Other")); len(entries) != 0 {
		t.Fatalf("duplicate left files behind: %v", entries)
	}
	if again, _ := store.Catalog.GetTrack(context.Background(), song.ID); again.Path != tr.Path {
		t.Fatalf("duplicate moved the original track to %q", again.Path)
	}
}
