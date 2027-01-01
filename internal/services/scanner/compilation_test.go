package scanner

import (
	"context"
	"fmt"
	"math/rand"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/persistence"
	"github.com/immerle/immerle/internal/testutil"
)

const vaAlbum = "The Wired CD: Rip. Sample. Mash. Share."

// writeVA writes n tracks by n different artists, all on vaAlbum, with no
// album-artist or compilation tag (like the real CD rip), and returns their paths.
func writeVA(t *testing.T, dir string, n int) []string {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	var paths []string
	for i := 1; i <= n; i++ {
		p := filepath.Join(dir, fmt.Sprintf("%02d - Artist %d - Song.mp3", i, i))
		testutil.GenerateAudio(t, p, testutil.AudioTags{
			Title: fmt.Sprintf("Song %d", i), Artist: fmt.Sprintf("Artist %d", i), Album: vaAlbum, Track: i,
		})
		paths = append(paths, p)
	}
	return paths
}

func allAlbums(t *testing.T, s *Scanner) []models.Album {
	t.Helper()
	albums, err := s.catalog.ListAlbums(context.Background(), persistence.AlbumListOptions{Size: 1000})
	if err != nil {
		t.Fatal(err)
	}
	return albums
}

// wantOneCompilation checks the library holds exactly one album: vaAlbum by
// Various Artists, a compilation of n tracks each keeping its own artist.
func wantOneCompilation(t *testing.T, s *Scanner, n int) {
	t.Helper()
	albums := allAlbums(t, s)
	if len(albums) != 1 {
		names := []string{}
		for _, a := range albums {
			names = append(names, a.Name+" / "+a.ArtistName)
		}
		t.Fatalf("want 1 album, got %d: %v", len(albums), names)
	}
	a := albums[0]
	if a.Name != vaAlbum || a.ArtistName != VariousArtists || !a.IsCompilation || a.SongCount != n {
		t.Fatalf("album = %q by %q compilation=%v songs=%d, want %q by %q compilation=true songs=%d",
			a.Name, a.ArtistName, a.IsCompilation, a.SongCount, vaAlbum, VariousArtists, n)
	}
	tracks, err := s.catalog.ListTracksByAlbum(context.Background(), a.ID)
	if err != nil {
		t.Fatal(err)
	}
	artists := map[string]bool{}
	for _, tr := range tracks {
		artists[tr.ArtistName] = true
	}
	if len(artists) != n {
		t.Fatalf("tracks kept %d distinct artists, want %d", len(artists), n)
	}
}

func TestVariousArtistsAlbumGroupedOnScan(t *testing.T) {
	root := t.TempDir()
	writeVA(t, filepath.Join(root, "The Wired CD"), 16)
	s := newScanner(t)
	if _, err := s.ScanPaths(context.Background(), []string{root}, ScanOptions{}); err != nil {
		t.Fatal(err)
	}
	wantOneCompilation(t, s, 16)
}

func TestVariousArtistsAlbumGroupedWhateverIngestOrder(t *testing.T) {
	ctx := context.Background()
	for _, order := range []string{"reverse", "random", "parallel"} {
		t.Run(order, func(t *testing.T) {
			paths := writeVA(t, filepath.Join(t.TempDir(), "uploads"), 6)
			s := newScanner(t)
			switch order {
			case "reverse":
				for i := len(paths) - 1; i >= 0; i-- {
					if _, err := s.IngestFile(ctx, paths[i]); err != nil {
						t.Fatal(err)
					}
				}
			case "random":
				for _, i := range rand.Perm(len(paths)) {
					if _, err := s.IngestFile(ctx, paths[i]); err != nil {
						t.Fatal(err)
					}
				}
			case "parallel":
				var wg sync.WaitGroup
				errs := make(chan error, len(paths))
				for _, p := range paths {
					wg.Add(1)
					go func() {
						defer wg.Done()
						_, err := s.IngestFile(ctx, p)
						errs <- err
					}()
				}
				wg.Wait()
				close(errs)
				for err := range errs {
					if err != nil {
						t.Fatal(err)
					}
				}
			}
			wantOneCompilation(t, s, 6)
		})
	}
}

func TestSingleArtistAlbumWithoutAlbumArtistUnchanged(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "Album")
	_ = os.MkdirAll(dir, 0o755)
	for i, artist := range []string{"Solo", "Solo", "Solo"} {
		testutil.GenerateAudio(t, filepath.Join(dir, fmt.Sprintf("%02d.mp3", i+1)),
			testutil.AudioTags{Title: fmt.Sprintf("T%d", i+1), Artist: artist, Album: "Solo Album", Track: i + 1})
	}
	s := newScanner(t)
	if _, err := s.ScanPaths(context.Background(), []string{root}, ScanOptions{}); err != nil {
		t.Fatal(err)
	}
	albums := allAlbums(t, s)
	if len(albums) != 1 || albums[0].ArtistName != "Solo" || albums[0].IsCompilation || albums[0].SongCount != 3 {
		t.Fatalf("want 1 non-compilation album by Solo with 3 tracks, got %+v", albums)
	}
}

func TestFeaturedArtistDoesNotMakeCompilation(t *testing.T) {
	for _, name := range []string{"Solo feat. Guest", "SOLO ft. Guest", "Solo (feat. Guest)"} {
		if mainArtist(name) != "solo" {
			t.Errorf("mainArtist(%q) = %q, want solo", name, mainArtist(name))
		}
	}
	if mainArtist("Earth, Wind & Fire") == mainArtist("Earth") {
		t.Error("mainArtist must only drop feat. credits")
	}
}

func TestSameAlbumNameInDifferentDirectoriesKeptSeparate(t *testing.T) {
	root := t.TempDir()
	for _, artist := range []string{"Queen", "ABBA"} {
		for i := 1; i <= 2; i++ {
			p := filepath.Join(root, artist, "Greatest Hits", fmt.Sprintf("%02d.mp3", i))
			_ = os.MkdirAll(filepath.Dir(p), 0o755)
			testutil.GenerateAudio(t, p, testutil.AudioTags{Title: fmt.Sprintf("%s %d", artist, i), Artist: artist, Album: "Greatest Hits", Track: i})
		}
	}
	s := newScanner(t)
	if _, err := s.ScanPaths(context.Background(), []string{root}, ScanOptions{}); err != nil {
		t.Fatal(err)
	}
	albums := allAlbums(t, s)
	if len(albums) != 2 {
		t.Fatalf("want 2 albums, got %d", len(albums))
	}
	for _, a := range albums {
		if a.ArtistName == VariousArtists || a.IsCompilation || a.SongCount != 2 {
			t.Fatalf("album %q by %q compilation=%v songs=%d, want a 2-track single-artist album", a.Name, a.ArtistName, a.IsCompilation, a.SongCount)
		}
	}
}

func TestExplicitAlbumArtistRespected(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "Tribute")
	_ = os.MkdirAll(dir, 0o755)
	for i := 1; i <= 3; i++ {
		testutil.GenerateAudio(t, filepath.Join(dir, fmt.Sprintf("%02d.mp3", i)), testutil.AudioTags{
			Title: fmt.Sprintf("T%d", i), Artist: fmt.Sprintf("Artist %d", i), AlbumArtist: "The Curator", Album: "Tribute", Track: i,
		})
	}
	s := newScanner(t)
	if _, err := s.ScanPaths(context.Background(), []string{root}, ScanOptions{}); err != nil {
		t.Fatal(err)
	}
	albums := allAlbums(t, s)
	if len(albums) != 1 || albums[0].ArtistName != "The Curator" || albums[0].SongCount != 3 {
		t.Fatalf("want 1 album by The Curator with 3 tracks, got %+v", albums)
	}
}

func TestCompilationTagWithSingleArtist(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "Hits")
	_ = os.MkdirAll(dir, 0o755)
	for i := 1; i <= 2; i++ {
		testutil.GenerateAudio(t, filepath.Join(dir, fmt.Sprintf("%02d.mp3", i)), testutil.AudioTags{
			Title: fmt.Sprintf("T%d", i), Artist: "Solo", Album: vaAlbum, Track: i, Compilation: true,
		})
	}
	s := newScanner(t)
	if _, err := s.ScanPaths(context.Background(), []string{root}, ScanOptions{}); err != nil {
		t.Fatal(err)
	}
	albums := allAlbums(t, s)
	if len(albums) != 1 || albums[0].ArtistName != VariousArtists || !albums[0].IsCompilation {
		t.Fatalf("want 1 compilation by %s, got %+v", VariousArtists, albums)
	}
}

func TestMultiDiscVariousArtistsSubfolders(t *testing.T) {
	root := t.TempDir()
	writeVA(t, filepath.Join(root, "Comp", "CD1"), 2)
	// CD2 holds other artists, under the same album name.
	dir := filepath.Join(root, "Comp", "CD2")
	_ = os.MkdirAll(dir, 0o755)
	for i := 3; i <= 4; i++ {
		testutil.GenerateAudio(t, filepath.Join(dir, fmt.Sprintf("%02d.mp3", i)), testutil.AudioTags{
			Title: fmt.Sprintf("Song %d", i), Artist: fmt.Sprintf("Artist %d", i), Album: vaAlbum, Track: i - 2, Disc: 2,
		})
	}
	s := newScanner(t)
	if _, err := s.ScanPaths(context.Background(), []string{root}, ScanOptions{}); err != nil {
		t.Fatal(err)
	}
	wantOneCompilation(t, s, 4)
}

// splitVA recreates the pre-fix state: each track of the only album, a
// compilation, on an album by its own artist. It returns the split album ids.
func splitVA(t *testing.T, s *Scanner) []string {
	t.Helper()
	ctx := context.Background()
	comp := allAlbums(t, s)[0]
	tracks, err := s.catalog.ListTracksByAlbum(ctx, comp.ID)
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, tr := range tracks {
		id, err := s.catalog.UpsertAlbum(ctx, models.Album{ID: "split-" + tr.ID, Name: vaAlbum, ArtistID: tr.ArtistID, CreatedAt: comp.CreatedAt})
		if err != nil {
			t.Fatal(err)
		}
		if err := s.catalog.SetTrackAlbum(ctx, tr.ID, id); err != nil {
			t.Fatal(err)
		}
		// Such a library predates the record of what was read, too.
		if err := s.catalog.DeleteScannedFile(ctx, tr.Path); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	if _, _, err := s.catalog.PruneEmptyAlbums(ctx, comp.CreatedAt.Add(time.Millisecond)); err != nil {
		t.Fatal(err)
	}
	if n := len(allAlbums(t, s)); n != len(tracks) {
		t.Fatalf("setup: want %d split albums, got %d", len(tracks), n)
	}
	return ids
}

// A library scanned before the fix holds one album per track artist; a full
// rescan must regroup it, and keep what users attached to the split albums.
func TestRescanRegroupsSplitVariousArtistsAlbum(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	writeVA(t, filepath.Join(root, "The Wired CD"), 5)
	store := testutil.NewStore(t)
	s := New(store.Catalog, store.Genres, NewExtractor("ffprobe"), t.TempDir(), testutil.NewLogger())
	if _, err := s.ScanPaths(ctx, []string{root}, ScanOptions{}); err != nil {
		t.Fatal(err)
	}
	split := splitVA(t, s)

	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	now := time.Now()
	for _, u := range []string{"ann", "bob"} {
		must(store.Users.Create(ctx, models.User{ID: u, Username: u, CreatedAt: now}))
	}
	// Every split album carries something, whichever file is scanned first.
	for i, id := range split {
		must(store.Annotations.SetStarred(ctx, "ann", models.ItemAlbum, id, true))
		must(store.Annotations.SetRating(ctx, "ann", models.ItemAlbum, id, i+1))
		must(store.Annotations.IncrementPlay(ctx, "ann", models.ItemAlbum, id, now))
		must(store.Shares.Create(ctx, models.Share{ID: "share-" + id, UserID: "ann", ItemType: models.ItemAlbum, ItemID: id, Secret: "secret-" + id, CreatedAt: now}))
		must(store.Activity.Insert(ctx, models.ActivityEvent{ID: "event-" + id, UserID: "ann", Type: "favorite", ItemType: models.ItemAlbum, ItemID: id, Privacy: "public", CreatedAt: now}))
	}
	must(store.Annotations.SetStarred(ctx, "bob", models.ItemAlbum, split[0], true))

	if _, err := s.ScanPaths(ctx, []string{root}, ScanOptions{}); err != nil {
		t.Fatal(err)
	}
	wantOneCompilation(t, s, 5)

	comp := allAlbums(t, s)[0].ID
	ann, err := store.Annotations.Get(ctx, "ann", models.ItemAlbum, comp)
	must(err)
	if ann.Starred == nil || ann.Rating != 5 || ann.PlayCount != 5 || ann.LastPlayed == nil {
		t.Errorf("ann's annotations not merged: %+v", ann)
	}
	bob, err := store.Annotations.Get(ctx, "bob", models.ItemAlbum, comp)
	must(err)
	if bob.Starred == nil || bob.PlayCount != 0 {
		t.Errorf("bob's star not kept: %+v", bob)
	}
	shares, err := store.Shares.ListByUser(ctx, "ann")
	must(err)
	events, err := store.Activity.ByAuthor(ctx, "ann", 50)
	must(err)
	if len(shares) != 5 || len(events) != 5 {
		t.Fatalf("kept %d shares and %d events, want 5 and 5", len(shares), len(events))
	}
	for i := range shares {
		if shares[i].ItemID != comp || events[i].ItemID != comp {
			t.Errorf("share or event still points at a split album: %+v %+v", shares[i], events[i])
		}
	}
}
