package immerle

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/immerle/immerle/internal/models"
)

func TestSongsByGenre(t *testing.T) {
	srv, token, _ := newBrowseEnv(t)

	var out struct {
		Songs []songView `json:"songs"`
	}
	if st := getJSON(t, srv, token, "/songs?genre=House", &out); st != http.StatusOK {
		t.Fatalf("songs by genre: status %d", st)
	}
	if len(out.Songs) != 2 { // Daft Punk / Discovery is tagged House
		t.Fatalf("expected 2 House songs, got %d", len(out.Songs))
	}
}

func TestAllSongsSortAndPage(t *testing.T) {
	srv, token, store := newBrowseEnv(t)
	titles := func(path string) string {
		t.Helper()
		var out struct {
			Songs []songView `json:"songs"`
		}
		if st := getJSON(t, srv, token, path, &out); st != http.StatusOK {
			t.Fatalf("%s: status %d", path, st)
		}
		var ts []string
		for _, s := range out.Songs {
			ts = append(ts, s.Title)
		}
		return strings.Join(ts, ",")
	}

	if got := titles("/songs?sort=title"); got != "Aerodynamic,One More Time,So What" {
		t.Fatalf("by title: %s", got)
	}
	if got := titles("/songs?sort=title&order=desc"); got != "So What,One More Time,Aerodynamic" {
		t.Fatalf("by title desc: %s", got)
	}
	if got := titles("/songs?sort=year&count=1&offset=1"); got != "Aerodynamic" { // 1959, then 2001 ties broken by title
		t.Fatalf("by year, page 2: %s", got)
	}
	if got := titles("/songs?sort=title&query=daft"); got != "Aerodynamic,One More Time" {
		t.Fatalf("filtered: %s", got)
	}

	// playCount counts the caller's own plays.
	var out struct {
		Songs []songView `json:"songs"`
	}
	getJSON(t, srv, token, "/songs?sort=title&query=so+what", &out)
	user, _ := store.Users.GetByUsername(context.Background(), "admin")
	_ = store.Annotations.IncrementPlay(context.Background(), user.ID, models.ItemTrack, out.Songs[0].ID, time.Now())
	if got := titles("/songs?sort=playCount&order=desc"); !strings.HasPrefix(got, "So What,") {
		t.Fatalf("by plays: %s", got)
	}

	// Anything outside the whitelist is refused, never spliced into SQL.
	for _, q := range []string{"sort=t.id%20DESC", "sort=title&order=sideways"} {
		if st := doStatus(t, srv, http.MethodGet, "/songs?"+q, token, nil); st != http.StatusBadRequest {
			t.Fatalf("%s: expected 400, got %d", q, st)
		}
	}
}

func TestAlbumsSort(t *testing.T) {
	srv, token, _ := newBrowseEnv(t)
	names := func(path string) string {
		t.Helper()
		var out struct {
			Albums []albumView `json:"albums"`
		}
		if st := getJSON(t, srv, token, path, &out); st != http.StatusOK {
			t.Fatalf("%s: status %d", path, st)
		}
		var ns []string
		for _, a := range out.Albums {
			ns = append(ns, a.Name)
		}
		return strings.Join(ns, ",")
	}
	if got := names("/albums?size=10&sort=year"); got != "Kind of Blue,Discovery" {
		t.Fatalf("by year: %s", got)
	}
	if got := names("/albums?size=10&sort=year&order=desc"); got != "Discovery,Kind of Blue" {
		t.Fatalf("by year desc: %s", got)
	}
	if got := names("/albums?size=10&sort=playCount&order=desc"); got != "Discovery,Kind of Blue" { // no plays: name breaks the tie
		t.Fatalf("by plays: %s", got)
	}
	if st := doStatus(t, srv, http.MethodGet, "/albums?sort=bogus", token, nil); st != http.StatusBadRequest {
		t.Fatalf("bogus sort: expected 400, got %d", st)
	}
}
