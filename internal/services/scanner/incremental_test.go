package scanner

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/immerle/immerle/internal/testutil"
)

// scan runs a scan and checks how many files it skipped and read.
func scan(t *testing.T, s *Scanner, root string, opts ScanOptions, unchanged, read int) Result {
	t.Helper()
	res, err := s.ScanPaths(context.Background(), []string{root}, opts)
	if err != nil {
		t.Fatal(err)
	}
	if res.Unchanged != unchanged || res.Added+res.Updated != read || res.Errors != 0 {
		t.Fatalf("want %d unchanged and %d read, got %+v", unchanged, read, res)
	}
	return res
}

func TestRescanReadsOnlyWhatChanged(t *testing.T) {
	root := buildLibrary(t)
	s := newScanner(t)
	s.SetWorkers(func() int { return 4 })
	album := filepath.Join(root, "Artist A", "Album 1")
	scan(t, s, root, ScanOptions{}, 0, 5)
	scan(t, s, root, ScanOptions{}, 5, 0)
	scan(t, s, root, ScanOptions{Full: true}, 0, 5)

	testutil.GenerateAudio(t, filepath.Join(album, "02.mp3"), testutil.AudioTags{Title: "Retagged", Artist: "Artist A", Album: "Album 1", Track: 2})
	scan(t, s, root, ScanOptions{}, 4, 1)
	if _, _, tracks, _ := s.catalog.Search(context.Background(), "Retagged", 0, 0, 10); len(tracks) != 1 {
		t.Fatalf("the new title was not picked up: %d tracks", len(tracks))
	}

	// Lyrics live in their own file: adding them leaves the audio untouched.
	if err := os.WriteFile(filepath.Join(album, "01.lrc"), []byte("[00:01.00]Hello"), 0o644); err != nil {
		t.Fatal(err)
	}
	scan(t, s, root, ScanOptions{}, 4, 1)

	if err := os.Remove(filepath.Join(album, "01.mp3")); err != nil {
		t.Fatal(err)
	}
	if res := scan(t, s, root, ScanOptions{}, 4, 0); res.Removed != 1 {
		t.Fatalf("removed %d tracks, want 1", res.Removed)
	}
}

// The tracks of a compilation are recognized by looking at each other, so
// skipping the unchanged ones must not split it, nor keep it once it is over.
func TestRescanKeepsCompilationsRight(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "The Wired CD")
	paths := writeVA(t, dir, 3)
	last, err := os.ReadFile(paths[2])
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(paths[2]); err != nil {
		t.Fatal(err)
	}
	s := newScanner(t)
	scan(t, s, root, ScanOptions{}, 0, 2)

	if err := os.WriteFile(paths[2], last, 0o644); err != nil {
		t.Fatal(err)
	}
	scan(t, s, root, ScanOptions{}, 2, 1)
	wantOneCompilation(t, s, 3)

	for _, p := range paths[1:] {
		if err := os.Remove(p); err != nil {
			t.Fatal(err)
		}
	}
	scan(t, s, root, ScanOptions{}, 0, 1)
	if a := allAlbums(t, s); len(a) != 1 || a[0].ArtistName != "Artist 1" {
		t.Fatalf("the remaining track is not back on its artist's album: %+v", a)
	}
}

// Identical files share one track: neither is read again, and the other one
// takes over when the file the track points to is deleted.
func TestRescanIdenticalFiles(t *testing.T) {
	root := t.TempDir()
	first, second := filepath.Join(root, "a.mp3"), filepath.Join(root, "b.mp3")
	testutil.GenerateAudio(t, first, testutil.AudioTags{Title: "Twin", Artist: "Artist", Album: "Album"})
	data, err := os.ReadFile(first)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(second, data, 0o644); err != nil {
		t.Fatal(err)
	}
	s := newScanner(t)
	scan(t, s, root, ScanOptions{}, 0, 2)
	scan(t, s, root, ScanOptions{}, 2, 0)

	paths, err := s.catalog.AllTrackPaths(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(paths) != 1 {
		t.Fatalf("want 1 track, got %v", paths)
	}
	for current, id := range paths {
		if err := os.Remove(current); err != nil {
			t.Fatal(err)
		}
		other := first
		if current == first {
			other = second
		}
		if res := scan(t, s, root, ScanOptions{}, 0, 1); res.Removed != 0 {
			t.Fatalf("the track was removed though %s is still there", other)
		}
		if after, _ := s.catalog.AllTrackPaths(context.Background()); after[other] != id {
			t.Fatalf("track %s should now point to %s: %v", id, other, after)
		}
	}
}
