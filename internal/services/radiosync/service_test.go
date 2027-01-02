package radiosync

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/persistence"
	"github.com/immerle/immerle/internal/testutil"
)

const webp = "RIFF\x04\x00\x00\x00WEBPVP8 "

// site serves files by path and query; a missing one is a 404. Down, it serves
// errors.
type site struct {
	mu    sync.Mutex
	files map[string]string
	hits  map[string]int
	down  bool
}

func setup(t *testing.T) (*site, *Service, *persistence.Store) {
	t.Helper()
	web := &site{files: map[string]string{"/v1/countries.json": `{"version":1,"countries":{"fr":{"count":2,"languages":{"fr":2,"<b>":1}},"<b>":{"count":1}}}`}, hits: map[string]int{}}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		web.mu.Lock()
		defer web.mu.Unlock()
		web.hits[r.URL.RequestURI()]++
		body, ok := web.files[r.URL.RequestURI()]
		switch {
		case web.down:
			w.WriteHeader(http.StatusServiceUnavailable)
		case !ok:
			http.NotFound(w, r)
		default:
			_, _ = w.Write([]byte(body))
		}
	}))
	t.Cleanup(srv.Close)
	store := testutil.NewStore(t)
	if err := store.Users.Create(context.Background(), models.User{ID: "u1", Username: "u", PasswordHash: "x", CreatedAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	return web, New(store.Radio, srv.URL+"/v1", t.TempDir(), func() bool { return true }, testutil.NewLogger()), store
}

func entry(slug, cover string) string {
	return `{"id":"builtin:` + slug + `","name":"` + slug + `","streamUrl":"https://` + slug + `.example/live","country":"fr","genres":["jazz","<b>"],"languages":["fr"],"cover":"` + cover + `","coverBackground":"light","future":1}`
}

func page(stations ...string) string {
	return `{"version":1,"stations":[` + strings.Join(stations, ",") + `],"next":48,"total":60,"genres":{"jazz":2,"<b>":1}}`
}

func like(t *testing.T, store *persistence.Store, id string) {
	t.Helper()
	if err := store.Radio.SetLiked(context.Background(), "u1", id, true); err != nil {
		t.Fatal(err)
	}
}

func TestSearchStoresNothingAndIsReused(t *testing.T) {
	web, svc, store := setup(t)
	ctx := context.Background()
	const call = "/v1/search?country=fr&q=le+jazz"
	web.files[call] = page(entry("fip", "covers/fip.1.webp"), strings.Replace(entry("bad", ""), "https://bad.example/live", "file:///etc/passwd", 1))
	for _, text := range []string{"le  Jazz", " LE jazz"} {
		got, err := svc.Search(ctx, Query{Text: text, Country: "fr"})
		if err != nil || len(got.Stations) != 1 || got.Stations[0].ID != "builtin:fip" || *got.Next != 48 || got.Total != 60 || len(got.Genres) != 1 {
			t.Fatalf("page = %+v, %v", got, err)
		}
	}
	if web.hits[call] != 1 {
		t.Fatalf("searched %d times", web.hits[call])
	}
	if all, _ := store.Radio.List(ctx); len(all) != 0 {
		t.Fatalf("browsing stored %+v", all)
	}

	// Down, the last answer is better than none, and a new search fails.
	web.down = true
	svc.answers["search?country=fr&q=le+jazz"] = answer{svc.answers["search?country=fr&q=le+jazz"].value, time.Now().Add(-2 * answerTTL)}
	if got, err := svc.Search(ctx, Query{Text: "le jazz", Country: "fr"}); err != nil || len(got.Stations) != 1 {
		t.Fatalf("down: %+v, %v", got, err)
	}
	if _, err := svc.Search(ctx, Query{Text: "new"}); err == nil {
		t.Fatal("expected an error")
	}
}

func TestInvalidAnswersAreRefused(t *testing.T) {
	web, svc, _ := setup(t)
	for name, body := range map[string]string{
		"not JSON":     "<html>",
		"next version": strings.Replace(page(), `"version":1`, `"version":2`, 1),
		"too big":      page() + strings.Repeat(" ", maxAnswerBytes),
	} {
		web.files["/v1/search?"] = body
		if _, err := svc.Search(context.Background(), Query{}); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
	countries, err := svc.Countries(context.Background())
	if err != nil || len(countries) != 1 || countries["fr"].Count != 2 || len(countries["fr"].Languages) != 1 {
		t.Fatalf("countries = %+v, %v", countries, err)
	}
}

func TestKeepThenRefresh(t *testing.T) {
	web, svc, store := setup(t)
	ctx := context.Background()
	web.files["/v1/stations/fip.json"] = entry("fip", "covers/fip.1.webp")
	web.files["/v1/stations/gone.json"] = entry("gone", "")
	web.files["/v1/stations/liar.json"] = entry("fip", "")
	custom := models.RadioStation{ID: persistence.NewStationID(), Name: "custom", StreamURL: "https://c/", CreatedAt: time.Now(), UpdatedAt: time.Now()}
	if err := store.Radio.Create(ctx, custom); err != nil {
		t.Fatal(err)
	}
	// From an older version: one that nobody likes, one with the logo of an admin.
	for _, st := range []models.RadioStation{{ID: "builtin:unused", Name: "unused", StreamURL: "https://u/"}, {ID: "builtin:old", Name: "old", StreamURL: "https://o/", CoverArt: "https://admin.example/logo.png"}} {
		if err := store.Radio.SaveBuiltin(ctx, st); err != nil {
			t.Fatal(err)
		}
	}
	web.files["/v1/stations/old.json"] = entry("old", "covers/old.1.webp")
	like(t, store, "builtin:old")
	for _, id := range []string{"builtin:fip", "builtin:gone"} {
		if err := svc.Keep(ctx, id); err != nil {
			t.Fatal(err)
		}
		like(t, store, id)
	}
	for _, id := range []string{"builtin:nope", "builtin:liar", "builtin:../x", "nope"} {
		if err := svc.Keep(ctx, id); err == nil {
			t.Errorf("%s was kept", id)
		}
	}
	if err := svc.Keep(ctx, "builtin:nope"); !errors.Is(err, persistence.ErrNotFound) {
		t.Fatalf("unknown station: %v", err)
	}

	// Down, nothing changes, not even what nobody likes.
	web.down = true
	if err := svc.Refresh(ctx); err == nil {
		t.Fatal("expected an error")
	}
	if all, _ := store.Radio.List(ctx); len(all) != 5 {
		t.Fatalf("a failed refresh left %d stations", len(all))
	}

	web.down = false
	web.files["/v1/stations/fip.json"] = strings.Replace(entry("fip", "covers/fip.2.webp"), "https://fip.example/live", "https://fip.example/new", 1)
	delete(web.files, "/v1/stations/gone.json")
	if err := svc.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	all, err := store.Radio.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]models.RadioStation{}
	for _, st := range all {
		got[st.Name] = st
	}
	if len(got) != 4 || got["custom"].ID == "" || got["gone"].ID == "" {
		t.Fatalf("stations = %+v", all)
	}
	if st := got["fip"]; st.StreamURL != "https://fip.example/new" || !strings.HasSuffix(st.CoverArt, "/v1/covers/fip.2.webp") || !st.CoverLight || strings.Join(st.Genres, " ") != "jazz" {
		t.Fatalf("station not refreshed: %+v", st)
	}
	if st := got["old"]; st.CoverArt != "https://admin.example/logo.png" || st.StreamURL != "https://old.example/live" {
		t.Fatalf("the logo of the admin was lost: %+v", st)
	}
}

func TestShareTheTopOfCountries(t *testing.T) {
	web, svc, store := setup(t)
	ctx := context.Background()
	web.files["/v1/search?country=fr&genre=jazz"] = page(entry("a", ""), entry("b", ""))
	web.files["/v1/search?country=fr&genre=jazz&offset=48"] = strings.Replace(page(entry("c", ""), entry("d", "")), `"next":48`, `"next":null`, 1)
	web.files["/v1/search?country=be&genre=jazz"] = strings.Replace(page(entry("e", "")), `"next":48`, `"next":null`, 1)
	like(t, store, "builtin:a")
	got, err := svc.Top(ctx, []string{"fr", "be"}, "jazz", "", 3)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, st := range got {
		names = append(names, st.Name)
	}
	if strings.Join(names, " ") != "a b c e" {
		t.Fatalf("top = %v", names)
	}
	if err := svc.Share(ctx, got); err != nil {
		t.Fatal(err)
	}
	// Everyone gets them, and the daily refresh leaves them.
	if err := svc.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	if kept, err := store.Radio.ListKept(ctx, "someone-else"); err != nil || len(kept) != 4 {
		t.Fatalf("kept = %+v, %v", kept, err)
	}
	// Taken back, one that a user likes stays theirs.
	if err := store.Radio.SetShared(ctx, []string{"builtin:a", "builtin:b"}, false); err != nil {
		t.Fatal(err)
	}
	if err := svc.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	if all, _ := store.Radio.List(ctx); len(all) != 3 {
		t.Fatalf("left = %+v", all)
	}
	if kept, _ := store.Radio.ListKept(ctx, "u1"); len(kept) != 3 {
		t.Fatalf("the liked station was lost: %+v", kept)
	}
}

func TestLogosAreCachedThenDropped(t *testing.T) {
	web, svc, store := setup(t)
	ctx := context.Background()
	web.files["/v1/covers/a.webp"] = webp
	web.files["/v1/covers/b.webp"] = webp
	old := time.Now().Add(-2 * coverTTL)
	files := map[string]string{}
	for _, slug := range []string{"a", "b"} {
		web.files["/v1/stations/"+slug+".json"] = entry(slug, "covers/"+slug+".webp")
		st, err := svc.Station(ctx, "builtin:"+slug)
		if err != nil {
			t.Fatal(err)
		}
		for range 2 {
			if files[slug], err = svc.Cover(ctx, st); err != nil {
				t.Fatal(err)
			}
		}
		if n := web.hits["/v1/covers/"+slug+".webp"]; n != 1 {
			t.Fatalf("logo downloaded %d times", n)
		}
		if err := os.Chtimes(files[slug], old, old); err != nil {
			t.Fatal(err)
		}
	}
	if err := svc.Keep(ctx, "builtin:a"); err != nil {
		t.Fatal(err)
	}
	like(t, store, "builtin:a")
	if err := svc.Refresh(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(files["a"]); err != nil {
		t.Fatalf("the logo of a kept station is gone: %v", err)
	}
	if _, err := os.Stat(files["b"]); !os.IsNotExist(err) {
		t.Fatalf("an old logo is still there: %v", err)
	}
}

func TestUnsafeCoversAreRefused(t *testing.T) {
	web, svc, _ := setup(t)
	ctx := context.Background()
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Error("another host was called") }))
	defer other.Close()
	web.files["/v1/covers/b.svg"] = "<svg/>"
	web.files["/v1/covers/c.webp"] = webp + strings.Repeat("x", maxCoverBytes)
	for slug, cover := range map[string]string{"a": other.URL + "/a.webp", "b": "covers/b.svg", "c": "covers/c.webp"} {
		web.files["/v1/stations/"+slug+".json"] = entry(slug, cover)
		st, err := svc.Station(ctx, "builtin:"+slug)
		if err != nil {
			t.Fatal(err)
		}
		if st.CoverArt == "" {
			continue
		}
		if file, err := svc.Cover(ctx, st); err == nil {
			t.Errorf("%s: logo %s accepted", slug, file)
		}
	}
}
