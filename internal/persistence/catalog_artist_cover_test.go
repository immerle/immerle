package persistence_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/testutil"
)

// An artist without a photo borrows their latest album's cover, and the photo
// wins as soon as there is one.
func TestArtistCoverFallsBackToLatestAlbum(t *testing.T) {
	ctx := context.Background()
	store := testutil.NewStore(t)
	now := time.Now()
	artistID, _ := store.Catalog.UpsertArtist(ctx, models.Artist{ID: uuid.NewString(), Name: "Artist", CreatedAt: now})

	cover := func() string {
		t.Helper()
		listed, err := store.Catalog.ListArtists(ctx)
		if err != nil || len(listed) != 1 {
			t.Fatalf("ListArtists: %v, %d artists", err, len(listed))
		}
		found, _, _, err := store.Catalog.Search(ctx, "artist", 10, 0, 0)
		if err != nil || len(found) != 1 {
			t.Fatalf("Search: %v, %d artists", err, len(found))
		}
		if listed[0].CoverArt != found[0].CoverArt {
			t.Fatalf("list and search disagree: %q and %q", listed[0].CoverArt, found[0].CoverArt)
		}
		return listed[0].CoverArt
	}

	if got := cover(); got != "" {
		t.Fatalf("no photo, no album: got %q", got)
	}
	if _, err := store.Catalog.UpsertAlbum(ctx, models.Album{ID: uuid.NewString(), Name: "Old", ArtistID: artistID, Year: 1999, CoverArt: "old-cover", CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
	latest, err := store.Catalog.UpsertAlbum(ctx, models.Album{ID: uuid.NewString(), Name: "New", ArtistID: artistID, Year: 2020, CreatedAt: now})
	if err != nil {
		t.Fatal(err)
	}
	if got := cover(); got != latest {
		t.Fatalf("expected the latest album %q, got %q", latest, got)
	}
	if err := store.Catalog.SetArtistCover(ctx, artistID, "photo"); err != nil {
		t.Fatal(err)
	}
	if got := cover(); got != "photo" {
		t.Fatalf("expected the photo, got %q", got)
	}
}
