package immerle

import (
	"context"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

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

func TestListIndexEndpoints(t *testing.T) {
	srv, token, store := newBrowseEnv(t)
	ctx := context.Background()
	now := time.Now()
	// Initials the fixture lacks: accented, lower-case, digit, symbol, other script.
	for _, r := range [][3]string{{"Émilie Simon", "Élan", "Éblouie"}, {"björk", "debut", "army of me"}, {"2Pac", "2 Unlimited", "(Intro)"}, {"Кино", "Группа крови", "Кукушка"}} {
		artistID, _ := store.Catalog.UpsertArtist(ctx, models.Artist{ID: uuid.NewString(), Name: r[0], CreatedAt: now})
		albumID, _ := store.Catalog.UpsertAlbum(ctx, models.Album{ID: uuid.NewString(), Name: r[1], ArtistID: artistID, CreatedAt: now})
		if _, err := store.Catalog.UpsertTrack(ctx, models.Track{ID: uuid.NewString(), Title: r[2], AlbumID: albumID, ArtistID: artistID, Path: uuid.NewString(), CreatedAt: now, UpdatedAt: now}); err != nil {
			t.Fatal(err)
		}
	}

	// Each initial leads to the first row of the list itself that starts with it.
	check := func(list string, column func(albumView, songView) string, params string) {
		t.Helper()
		var index listIndexView
		if st := getJSON(t, srv, token, "/"+list+"/index?"+params, &index); st != http.StatusOK {
			t.Fatalf("%s index?%s: status %d", list, params, st)
		}
		var page struct {
			Albums []albumView `json:"albums"`
			Songs  []songView  `json:"songs"`
		}
		getJSON(t, srv, token, "/"+list+"?size=500&count=500&"+params, &page)
		var values []string
		for _, a := range page.Albums {
			values = append(values, column(a, songView{}))
		}
		for _, s := range page.Songs {
			values = append(values, column(albumView{}, s))
		}
		first := func(s string) string { return strings.ToLower(string([]rune(s + " ")[0])) }
		if index.Total != len(values) || len(index.Initials) == 0 {
			t.Fatalf("%s index?%s: total %d and %d initials for %d rows", list, params, index.Total, len(index.Initials), len(values))
		}
		for _, in := range index.Initials {
			at := slices.IndexFunc(values, func(v string) bool { return first(v) == first(in.Initial) })
			if at != in.Offset {
				t.Fatalf("%s index?%s: %q at %d, first in the list at %d: %q", list, params, in.Initial, in.Offset, at, values)
			}
		}
	}
	name := func(a albumView, _ songView) string { return a.Name }
	title := func(_ albumView, s songView) string { return s.Title }
	for _, order := range []string{"asc", "desc"} {
		check("albums", name, "sort=name&order="+order)
		check("albums", func(a albumView, _ songView) string { return a.Artist }, "sort=artist&order="+order)
		check("songs", title, "sort=title&order="+order)
		check("songs", func(_ albumView, s songView) string { return s.Album }, "sort=album&order="+order)
		check("songs", title, "sort=title&query=e&order="+order)
	}

	// Other sorts only have the total; a bad sort is refused.
	var byYear listIndexView
	if getJSON(t, srv, token, "/albums/index?sort=year", &byYear); byYear.Total != 6 || len(byYear.Initials) != 0 {
		t.Fatalf("albums by year: %+v", byYear)
	}
	for _, path := range []string{"/albums/index?sort=bogus", "/songs/index?sort=t.id", "/songs/index?sort=title&order=sideways"} {
		if st := doStatus(t, srv, http.MethodGet, path, token, nil); st != http.StatusBadRequest {
			t.Fatalf("%s: expected 400, got %d", path, st)
		}
	}
}
