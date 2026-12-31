package scanner

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/testutil"
)

// buildLibrary writes a small fixture library: 2 artists, 3 albums, 5 tracks.
func buildLibrary(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	mk := func(rel string, tags testutil.AudioTags) {
		p := filepath.Join(root, rel)
		_ = os.MkdirAll(filepath.Dir(p), 0o755)
		testutil.GenerateAudio(t, p, tags)
	}
	mk("Artist A/Album 1/01.mp3", testutil.AudioTags{Title: "A1T1", Artist: "Artist A", Album: "Album 1", Track: 1, Genre: "Rock", Year: 2001, MBID: "mbid-a1t1"})
	mk("Artist A/Album 1/02.mp3", testutil.AudioTags{Title: "A1T2", Artist: "Artist A", Album: "Album 1", Track: 2, Genre: "Rock", Year: 2001})
	mk("Artist A/Album 2/01.mp3", testutil.AudioTags{Title: "A2T1", Artist: "Artist A", Album: "Album 2", Track: 1, Genre: "Pop", Year: 2005})
	mk("Artist B/Album 3/01.mp3", testutil.AudioTags{Title: "B3T1", Artist: "Artist B", Album: "Album 3", Track: 1, Genre: "Jazz", Year: 2010})
	mk("Artist B/Album 3/02.mp3", testutil.AudioTags{Title: "B3T2", Artist: "Artist B", Album: "Album 3", Track: 2, Genre: "Jazz", Year: 2010})
	return root
}

func newScanner(t *testing.T) *Scanner {
	store := testutil.NewStore(t)
	coversDir := filepath.Join(t.TempDir(), "covers")
	logger := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelWarn}))
	return New(store.Catalog, store.Genres, NewExtractor("ffprobe"), coversDir, logger)
}

func TestExtractEnrichedMetadata(t *testing.T) {
	if !testutil.FFmpegAvailable() {
		t.Skip("ffmpeg not available")
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "track.mp3")
	testutil.GenerateAudio(t, path, testutil.AudioTags{
		Title: "Clair de Lune", Artist: "Various", Album: "Suite Bergamasque",
		Composer: "Claude Debussy", BPM: 132, ReplayGain: "-6.50 dB",
		Work: "Suite Bergamasque", Movement: 3,
		Performer: "Pascal Rogé", Producer: "Anne Faulkner; Bob Lyric",
		ISRC: "FRZ039800212",
	})
	// A .lrc sidecar should win over embedded lyrics.
	if err := os.WriteFile(filepath.Join(dir, "track.lrc"), []byte("[00:12.50]Hello\nworld"), 0o644); err != nil {
		t.Fatal(err)
	}
	md, err := NewExtractor("ffprobe").Extract(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	if md.Composer != "Claude Debussy" {
		t.Errorf("composer = %q, want Claude Debussy", md.Composer)
	}
	if md.BPM != 132 {
		t.Errorf("bpm = %d, want 132", md.BPM)
	}
	if md.ReplayGainTrack != -6.5 {
		t.Errorf("replaygain track = %v, want -6.5", md.ReplayGainTrack)
	}
	if md.Work != "Suite Bergamasque" {
		t.Errorf("work = %q, want Suite Bergamasque", md.Work)
	}
	if md.MovementNo != 3 {
		t.Errorf("movement = %d, want 3", md.MovementNo)
	}
	if md.Lyrics != "[00:12.50]Hello\nworld" {
		t.Errorf("lyrics = %q, want the .lrc sidecar content", md.Lyrics)
	}
	if md.ISRC != "FRZ039800212" {
		t.Errorf("isrc = %q, want FRZ039800212", md.ISRC)
	}
	// performer + 2 producers = 3 participants (order-independent).
	roles := map[string][]string{}
	for _, p := range md.Participants {
		roles[p.Role] = append(roles[p.Role], p.Name)
	}
	if len(roles["performer"]) != 1 || roles["performer"][0] != "Pascal Rogé" {
		t.Errorf("performer participants = %v", roles["performer"])
	}
	if len(roles["producer"]) != 2 {
		t.Errorf("producer participants = %v, want 2", roles["producer"])
	}
}

func TestFullScanCounts(t *testing.T) {
	if !testutil.FFmpegAvailable() {
		t.Skip("ffmpeg not available")
	}
	root := buildLibrary(t)
	s := newScanner(t)
	store := s.catalog

	ctx := context.Background()
	res, err := s.ScanPaths(ctx, []string{root}, ScanOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if res.Scanned != 5 || res.Added != 5 {
		t.Fatalf("expected 5 scanned/added, got scanned=%d added=%d", res.Scanned, res.Added)
	}
	artists, albums, tracks, err := store.Stats(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if artists != 2 || albums != 3 || tracks != 5 {
		t.Fatalf("expected 2 artists / 3 albums / 5 tracks, got %d / %d / %d", artists, albums, tracks)
	}
}

func TestRescanNoDuplicates(t *testing.T) {
	if !testutil.FFmpegAvailable() {
		t.Skip("ffmpeg not available")
	}
	root := buildLibrary(t)
	s := newScanner(t)
	ctx := context.Background()

	if _, err := s.ScanPaths(ctx, []string{root}, ScanOptions{}); err != nil {
		t.Fatal(err)
	}
	res2, err := s.ScanPaths(ctx, []string{root}, ScanOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if res2.Added != 0 {
		t.Fatalf("rescan added %d tracks, expected 0", res2.Added)
	}
	artists, albums, tracks, _ := s.catalog.Stats(ctx)
	if artists != 2 || albums != 3 || tracks != 5 {
		t.Fatalf("rescan changed counts: %d / %d / %d", artists, albums, tracks)
	}
}

func TestRenamePreservesAnnotations(t *testing.T) {
	if !testutil.FFmpegAvailable() {
		t.Skip("ffmpeg not available")
	}
	root := buildLibrary(t)
	store := testutil.NewStore(t)
	coversDir := filepath.Join(t.TempDir(), "covers")
	logger := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelWarn}))
	s := New(store.Catalog, store.Genres, NewExtractor("ffprobe"), coversDir, logger)
	ctx := context.Background()

	if _, err := s.ScanPaths(ctx, []string{root}, ScanOptions{}); err != nil {
		t.Fatal(err)
	}

	// Find the track with an MBID and star it for a user.
	_, _, tracks, _ := store.Catalog.Search(ctx, "A1T1", 10, 10, 10)
	if len(tracks) == 0 {
		t.Fatal("seed track not found")
	}
	track := tracks[0]

	user := models.User{ID: uuid.NewString(), Username: "u", PasswordHash: "x", CreatedAt: time.Now()}
	if err := store.Users.Create(ctx, user); err != nil {
		t.Fatal(err)
	}
	if err := store.Annotations.SetStarred(ctx, user.ID, models.ItemTrack, track.ID, true); err != nil {
		t.Fatal(err)
	}

	// Rename the file on disk (path changes, content/MBID stable).
	oldPath := track.Path
	newPath := filepath.Join(filepath.Dir(oldPath), "renamed.mp3")
	if err := os.Rename(oldPath, newPath); err != nil {
		t.Fatal(err)
	}

	if _, err := s.ScanPaths(ctx, []string{root}, ScanOptions{}); err != nil {
		t.Fatal(err)
	}

	// The track id must be unchanged (matched by MBID/hash), and the star kept.
	_, _, tracks2, _ := store.Catalog.Search(ctx, "A1T1", 10, 10, 10)
	if len(tracks2) != 1 {
		t.Fatalf("expected exactly 1 matching track after rename, got %d", len(tracks2))
	}
	if tracks2[0].ID != track.ID {
		t.Fatalf("track identity changed on rename: %s -> %s", track.ID, tracks2[0].ID)
	}
	ann, err := store.Annotations.Get(ctx, user.ID, models.ItemTrack, track.ID)
	if err != nil {
		t.Fatal(err)
	}
	if ann.Starred == nil {
		t.Fatal("annotation lost after rename")
	}
}

func TestRetagPrunesEmptyAlbumsAndArtists(t *testing.T) {
	if !testutil.FFmpegAvailable() {
		t.Skip("ffmpeg not available")
	}
	root := buildLibrary(t)
	store := testutil.NewStore(t)
	logger := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelWarn}))
	s := New(store.Catalog, store.Genres, NewExtractor("ffprobe"), filepath.Join(t.TempDir(), "covers"), logger)
	ctx := context.Background()

	if _, err := s.ScanPaths(ctx, []string{root}, ScanOptions{}); err != nil {
		t.Fatal(err)
	}
	_, oldAlbums, _, _ := store.Catalog.Search(ctx, "Album 3", 0, 10, 0)
	if len(oldAlbums) != 1 {
		t.Fatalf("expected Album 3 after first scan, got %d", len(oldAlbums))
	}
	user := models.User{ID: uuid.NewString(), Username: "u", PasswordHash: "x", CreatedAt: time.Now()}
	if err := store.Users.Create(ctx, user); err != nil {
		t.Fatal(err)
	}
	if err := store.Annotations.SetStarred(ctx, user.ID, models.ItemAlbum, oldAlbums[0].ID, true); err != nil {
		t.Fatal(err)
	}

	// Retag Artist B's files to a different artist spelling, same album title.
	for i, title := range []string{"B3T1", "B3T2"} {
		p := filepath.Join(root, "Artist B", "Album 3", fmt.Sprintf("%02d.mp3", i+1))
		testutil.GenerateAudio(t, p, testutil.AudioTags{Title: title, Artist: "Artist Bee", Album: "Album 3", Track: i + 1})
	}
	if _, err := s.ScanPaths(ctx, []string{root}, ScanOptions{}); err != nil {
		t.Fatal(err)
	}

	artists, albums, tracks, _ := store.Catalog.Stats(ctx)
	if artists != 2 || albums != 3 || tracks != 5 {
		t.Fatalf("expected 2 artists / 3 albums / 5 tracks after retag, got %d / %d / %d", artists, albums, tracks)
	}
	ann, err := store.Annotations.Get(ctx, user.ID, models.ItemAlbum, oldAlbums[0].ID)
	if err == nil && ann.Starred != nil {
		t.Fatal("star on the pruned album was kept")
	}
}

// Parallel uploads of one new album must not race on creating its artist/album
// rows (unique indexes): every ingest succeeds and they share one album.
func TestParallelIngestSameNewAlbum(t *testing.T) {
	store := testutil.NewStore(t)
	s := New(store.Catalog, store.Genres, NewExtractor("ffprobe"), filepath.Join(t.TempDir(), "covers"), testutil.NewLogger())
	dir := t.TempDir()
	var paths []string
	for i := 1; i <= 8; i++ {
		p := filepath.Join(dir, fmt.Sprintf("%02d.mp3", i))
		testutil.GenerateAudio(t, p, testutil.AudioTags{Title: fmt.Sprint("T", i), Artist: "New Artist", Album: "New Album", Track: i})
		paths = append(paths, p)
	}
	var wg sync.WaitGroup
	errs := make(chan error, len(paths))
	for _, p := range paths {
		wg.Add(1)
		go func(p string) {
			defer wg.Done()
			if _, err := s.IngestFile(context.Background(), p); err != nil {
				errs <- err
			}
		}(p)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Error(err)
	}
	artists, albums, tracks, err := store.Catalog.Stats(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if artists != 1 || albums != 1 || tracks != len(paths) {
		t.Fatalf("want 1 artist / 1 album / %d tracks, got %d / %d / %d", len(paths), artists, albums, tracks)
	}
}
