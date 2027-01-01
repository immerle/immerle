package persistence_test

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/persistence"
	"github.com/immerle/immerle/internal/testutil"
)

// TestListIndex checks that every initial of the album and track indexes
// points at the first row starting with it in the list itself. Set
// IMMERLE_TEST_DB_DSN to run it on Postgres, whose collation differs.
func TestListIndex(t *testing.T) {
	store := testutil.NewStore(t)
	ctx := context.Background()
	now := time.Now()
	artists := map[string]string{}
	add := func(artist, album, title, genre string) {
		t.Helper()
		if artists[artist] == "" {
			artists[artist], _ = store.Catalog.UpsertArtist(ctx, models.Artist{ID: uuid.NewString(), Name: artist, CreatedAt: now})
		}
		albumID, err := store.Catalog.UpsertAlbum(ctx, models.Album{ID: uuid.NewString(), Name: album, ArtistID: artists[artist], CreatedAt: now})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := store.Catalog.UpsertTrack(ctx, models.Track{
			ID: uuid.NewString(), Title: title, Genre: genre, AlbumID: albumID, ArtistID: artists[artist],
			Path: uuid.NewString(), CreatedAt: now, UpdatedAt: now,
		}); err != nil {
			t.Fatal(err)
		}
	}
	add("The Beatles", "Abbey Road", "Come Together", "Rock")
	add("The Beatles", "Abbey Road", "Something", "Rock")
	add("björk", "abbey live", "army of me", "électro")
	add("Émilie Simon", "Élan", "Fleur de saison", "")
	add("Zaz", "Être", "Éblouie", "Pop")
	add("The White Stripes", "Elephant", "Seven Nation Army", "Rock")
	add("2Pac", "2 Unlimited", "California Love", "")
	add("Oasis", "(What's the Story)", "Wonderwall", "Rock")
	add("Queen", "Queen II", "Seven Seas of Rhye", "Rock")
	add("Queen", "A Night at the Opera", "Bohemian Rhapsody", "Rock")
	add("Кино", "Группа крови", "Кукушка", "Рок")
	add("Zaz", "Zaz", "Je veux", "Pop")

	for _, desc := range []bool{false, true} {
		for _, key := range []string{"name", "artist"} {
			index, err := store.Catalog.AlbumIndex(ctx, persistence.AlbumListOptions{Sort: key, Desc: desc})
			if err != nil {
				t.Fatal(err)
			}
			albums, _ := store.Catalog.ListAlbums(ctx, persistence.AlbumListOptions{Type: "alphabeticalByName", Sort: key, Desc: desc, Size: 100})
			var values []string
			for _, a := range albums {
				values = append(values, map[string]string{"name": a.Name, "artist": a.ArtistName}[key])
			}
			checkIndex(t, "albums by "+key, desc, index, values)
		}
		for _, query := range []string{"", "a"} {
			for _, key := range []string{"title", "artist", "album", "genre"} {
				index, err := store.Catalog.TrackIndex(ctx, persistence.TrackListOptions{Sort: key, Desc: desc, Query: query})
				if err != nil {
					t.Fatal(err)
				}
				tracks, _ := store.Catalog.ListAllTracks(ctx, persistence.TrackListOptions{Sort: key, Desc: desc, Query: query, Size: 100})
				var values []string
				for _, tr := range tracks {
					values = append(values, map[string]string{"title": tr.Title, "artist": tr.ArtistName, "album": tr.AlbumName, "genre": tr.Genre}[key])
				}
				checkIndex(t, "tracks by "+key+" matching "+query, desc, index, values)
			}
		}
	}

	// Other sorts only count.
	if index, _ := store.Catalog.AlbumIndex(ctx, persistence.AlbumListOptions{Sort: "year"}); index.Total != 11 || len(index.Initials) != 0 {
		t.Fatalf("albums by year: %+v", index)
	}
	if index, _ := store.Catalog.TrackIndex(ctx, persistence.TrackListOptions{Sort: "duration"}); index.Total != 12 || len(index.Initials) != 0 {
		t.Fatalf("tracks by duration: %+v", index)
	}
}

// checkIndex compares index with the sort column of the list, in list order.
func checkIndex(t *testing.T, what string, desc bool, index persistence.ListIndex, values []string) {
	t.Helper()
	first := func(s string) string {
		for _, r := range s {
			return strings.ToLower(string(r))
		}
		return ""
	}
	want := map[string]int{}
	for i, v := range values {
		if _, seen := want[first(v)]; !seen {
			want[first(v)] = i
		}
	}
	if index.Total != len(values) || len(index.Initials) != len(want) {
		t.Fatalf("%s (desc %v): total %d and %d initials, want %d and %d: %+v", what, desc, index.Total, len(index.Initials), len(values), len(want), index.Initials)
	}
	for i, in := range index.Initials {
		if at, ok := want[first(in.Initial)]; !ok || at != in.Offset || (i > 0 && in.Offset <= index.Initials[i-1].Offset) {
			t.Fatalf("%s (desc %v): initial %q at %d, the list has it first at %d: %+v in %q", what, desc, in.Initial, in.Offset, at, index.Initials, values)
		}
	}
}
