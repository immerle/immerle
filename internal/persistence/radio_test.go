package persistence_test

import (
	"context"
	"testing"
	"time"

	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/persistence"
	"github.com/immerle/immerle/internal/testutil"
)

func TestRadioBuiltinsAndCRUD(t *testing.T) {
	store := testutil.NewStore(t)
	ctx := context.Background()

	// Syncing is idempotent, and prunes only when asked to.
	list := []models.RadioStation{
		{ID: "builtin:a", Name: "A", StreamURL: "https://a/s", Country: "fr"},
		{ID: "builtin:b", Name: "B", StreamURL: "https://b/s", Country: "gb"},
	}
	orphan := models.RadioStation{ID: "builtin:gone", Name: "Gone", StreamURL: "https://x/s", Country: "fr", Builtin: true, CreatedAt: time.Now(), UpdatedAt: time.Now()}
	if err := store.Radio.Create(ctx, orphan); err != nil {
		t.Fatal(err)
	}
	if err := store.Radio.SyncBuiltins(ctx, list, false); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Radio.Get(ctx, orphan.ID); err != nil {
		t.Fatalf("built-in pruned without being asked: %v", err)
	}
	if err := store.Radio.SyncBuiltins(ctx, list, true); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Radio.Get(ctx, orphan.ID); err != persistence.ErrNotFound {
		t.Fatalf("orphan built-in not pruned: err=%v", err)
	}
	seeded, err := store.Radio.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(seeded) != len(list) {
		t.Fatalf("got %d built-in stations, want %d", len(seeded), len(list))
	}
	builtinCount := len(seeded)
	for _, s := range seeded {
		if !s.Builtin {
			t.Fatalf("seeded station %q not flagged builtin", s.Name)
		}
		if s.Country == "" {
			t.Fatalf("seeded station %q has no country", s.Name)
		}
		// Built-ins are protected from deletion.
		if err := store.Radio.Delete(ctx, s.ID); err != nil {
			t.Fatal(err)
		}
	}
	if after, _ := store.Radio.List(ctx); len(after) != builtinCount {
		t.Fatalf("built-ins deleted: %d remain, want %d", len(after), builtinCount)
	}

	// Custom stations are creatable and deletable.
	now := time.Now()
	st := models.RadioStation{ID: persistence.NewStationID(), Name: "My Stream", StreamURL: "https://example.com/stream", CreatedAt: now, UpdatedAt: now}
	if err := store.Radio.Create(ctx, st); err != nil {
		t.Fatal(err)
	}
	if err := store.Radio.Delete(ctx, st.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Radio.Get(ctx, st.ID); err != persistence.ErrNotFound {
		t.Fatalf("custom station not deleted: err=%v", err)
	}
}

func TestRadioLikes(t *testing.T) {
	store := testutil.NewStore(t)
	ctx := context.Background()
	now := time.Now()

	user := models.User{ID: "u1", Username: "u", PasswordHash: "x", CreatedAt: now}
	if err := store.Users.Create(ctx, user); err != nil {
		t.Fatal(err)
	}
	st := models.RadioStation{ID: "builtin:test", Name: "Test", StreamURL: "https://x/s", Country: "fr", CreatedAt: now, UpdatedAt: now}
	if err := store.Radio.Create(ctx, st); err != nil {
		t.Fatal(err)
	}

	// Like, then verify it shows up for the user and nowhere in track stars.
	if err := store.Radio.SetLiked(ctx, user.ID, st.ID, true); err != nil {
		t.Fatal(err)
	}
	liked, err := store.Radio.LikedIDs(ctx, user.ID)
	if err != nil {
		t.Fatal(err)
	}
	if liked[st.ID].IsZero() {
		t.Fatal("station not marked liked")
	}
	if starred, _ := store.Annotations.ListStarred(ctx, user.ID, models.ItemTrack); len(starred) != 0 {
		t.Fatalf("radio like leaked into track stars: %v", starred)
	}
	withLike, _ := store.Radio.ListForUser(ctx, user.ID)
	if len(withLike) != 1 || !withLike[0].Liked {
		t.Fatalf("ListForUser did not reflect like: %+v", withLike)
	}

	// Unlike clears it.
	if err := store.Radio.SetLiked(ctx, user.ID, st.ID, false); err != nil {
		t.Fatal(err)
	}
	if liked, _ := store.Radio.LikedIDs(ctx, user.ID); !liked[st.ID].IsZero() {
		t.Fatal("station still liked after unlike")
	}
}

// Clients that cannot browse the catalogue get the stations the user picked and
// the ones an admin added, not the thousands of built-in ones.
func TestRadioListKept(t *testing.T) {
	store := testutil.NewStore(t)
	ctx := context.Background()
	if err := store.Users.Create(ctx, models.User{ID: "u1", Username: "u", PasswordHash: "x", CreatedAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	if err := store.Radio.SyncBuiltins(ctx, []models.RadioStation{
		{ID: "builtin:liked", Name: "Liked", StreamURL: "https://a/s"}, {ID: "builtin:other", Name: "Other", StreamURL: "https://b/s"},
	}, true); err != nil {
		t.Fatal(err)
	}
	custom := models.RadioStation{ID: persistence.NewStationID(), Name: "Custom", StreamURL: "https://c/s", CreatedAt: time.Now(), UpdatedAt: time.Now()}
	if err := store.Radio.Create(ctx, custom); err != nil {
		t.Fatal(err)
	}
	if err := store.Radio.SetLiked(ctx, "u1", "builtin:liked", true); err != nil {
		t.Fatal(err)
	}
	kept, err := store.Radio.ListKept(ctx, "u1")
	if err != nil || len(kept) != 2 {
		t.Fatalf("kept = %+v, err = %v", kept, err)
	}
	for _, st := range kept {
		if st.Name == "Other" {
			t.Fatal("a station nobody picked is listed")
		}
	}
}
