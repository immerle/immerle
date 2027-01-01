package radiosync

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/immerle/immerle/internal/core"
	"github.com/immerle/immerle/internal/models"
	"github.com/immerle/immerle/internal/persistence"
	"github.com/immerle/immerle/internal/testutil"
)

const webp = "RIFF\x04\x00\x00\x00WEBPVP8 "

// site serves files by path; a missing one is a 404.
type site struct {
	files map[string]string
	hits  map[string]int
}

func setup(t *testing.T) (*site, *Service, *persistence.Store) {
	t.Helper()
	web := &site{files: map[string]string{}, hits: map[string]int{}}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		web.hits[r.URL.Path]++
		body, ok := web.files[r.URL.Path]
		if !ok {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	store := testutil.NewStore(t)
	on := func() bool { return true }
	return web, New(store.Radio, srv.URL+"/v1/stations.json", t.TempDir(), on, testutil.NewLogger()), store
}

func list(stations ...string) string {
	return `{"version":1,"stations":[` + strings.Join(stations, ",") + `]}`
}

func entry(slug, cover string) string {
	return `{"id":"builtin:` + slug + `","name":"` + slug + `","streamUrl":"https://` + slug + `.example/live","country":"fr","cover":"` + cover + `","future":1}`
}

func names(t *testing.T, store *persistence.Store) string {
	t.Helper()
	all, err := store.Radio.List(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	out := make([]string, len(all))
	for i, s := range all {
		out[i] = s.Name
	}
	return strings.Join(out, " ")
}

func create(t *testing.T, store *persistence.Store, st models.RadioStation) {
	t.Helper()
	st.StreamURL, st.CreatedAt, st.UpdatedAt = "https://old.example/", time.Now(), time.Now()
	if err := store.Radio.Create(context.Background(), st); err != nil {
		t.Fatal(err)
	}
}

func TestSyncUpdatesBuiltinsOnly(t *testing.T) {
	web, svc, store := setup(t)
	ctx := context.Background()
	create(t, store, models.RadioStation{ID: "builtin:nrj", Name: "old", Builtin: true, CoverArt: "embed:fr/covers/nrj.webp"})
	create(t, store, models.RadioStation{ID: "builtin:gone", Name: "gone", Builtin: true})
	create(t, store, models.RadioStation{ID: persistence.NewStationID(), Name: "custom"})
	if err := store.Users.Create(ctx, models.User{ID: "u1", Username: "u", PasswordHash: "x", CreatedAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	if err := store.Radio.SetLiked(ctx, "u1", "builtin:nrj", true); err != nil {
		t.Fatal(err)
	}

	web.files["/v1/stations.json"] = list(entry("nrj", "covers/nrj.1.webp"), entry("fip", ""))
	web.files["/v1/covers/nrj.1.webp"] = webp
	if err := svc.SyncNow(ctx); err != nil {
		t.Fatal(err)
	}
	if got := names(t, store); got != "custom nrj fip" {
		t.Fatalf("stations = %q", got)
	}
	st, err := store.Radio.Get(ctx, "builtin:nrj")
	if err != nil || st.StreamURL != "https://nrj.example/live" || !strings.HasSuffix(st.CoverArt, "/v1/covers/nrj.1.webp") {
		t.Fatalf("station not refreshed: %+v %v", st, err)
	}
	if liked, _ := store.Radio.LikedIDs(ctx, "u1"); !liked["builtin:nrj"] {
		t.Fatal("the like was lost")
	}
	if data, _ := os.ReadFile(core.RadioCoverPath(svc.coversDir, "builtin:nrj")); string(data) != webp {
		t.Fatalf("logo not saved: %q", data)
	}

	// An unchanged logo is not downloaded again; a changed one is.
	if err := svc.SyncNow(ctx); err != nil {
		t.Fatal(err)
	}
	if n := web.hits["/v1/covers/nrj.1.webp"]; n != 1 {
		t.Fatalf("logo downloaded %d times", n)
	}
	web.files["/v1/stations.json"] = list(entry("nrj", "covers/nrj.2.webp"))
	web.files["/v1/covers/nrj.2.webp"] = webp + "2"
	if err := svc.SyncNow(ctx); err != nil {
		t.Fatal(err)
	}
	if data, _ := os.ReadFile(core.RadioCoverPath(svc.coversDir, "builtin:nrj")); string(data) != webp+"2" {
		t.Fatalf("logo not replaced: %q", data)
	}
}

func TestFailedSyncChangesNothing(t *testing.T) {
	web, svc, store := setup(t)
	ctx := context.Background()
	web.files["/v1/stations.json"] = list(entry("nrj", ""), entry("fip", ""))
	if err := svc.SyncNow(ctx); err != nil {
		t.Fatal(err)
	}
	for name, body := range map[string]string{
		"not JSON":     "<html>",
		"cut":          list(entry("nrj", ""))[:60],
		"empty":        list(),
		"all invalid":  list(`{"id":"nope"}`),
		"next version": `{"version":2,"stations":[` + entry("nrj", "") + `]}`,
		"too big":      list(entry("nrj", "")) + strings.Repeat(" ", maxListBytes),
	} {
		web.files["/v1/stations.json"] = body
		if err := svc.SyncNow(ctx); err == nil {
			t.Errorf("%s: expected an error", name)
		}
		if got := names(t, store); got != "nrj fip" {
			t.Fatalf("%s: stations = %q", name, got)
		}
	}
	delete(web.files, "/v1/stations.json")
	if err := svc.SyncNow(ctx); err == nil || names(t, store) != "nrj fip" {
		t.Fatalf("404: err=%v stations=%q", err, names(t, store))
	}
}

func TestInvalidEntriesAreSkippedWithoutPruning(t *testing.T) {
	web, svc, store := setup(t)
	ctx := context.Background()
	custom := persistence.NewStationID()
	create(t, store, models.RadioStation{ID: custom, Name: "custom"})
	create(t, store, models.RadioStation{ID: "builtin:kept", Name: "kept", Builtin: true})
	web.files["/v1/stations.json"] = list(
		entry("nrj", ""),
		strings.Replace(entry("kept", ""), "https://kept.example/live", "file:///etc/passwd", 1),
		`{"id":"`+custom+`","name":"stolen","streamUrl":"https://x.example/","country":"fr"}`,
	)
	if err := svc.SyncNow(ctx); err != nil {
		t.Fatal(err)
	}
	if got := names(t, store); got != "custom kept nrj" {
		t.Fatalf("stations = %q", got)
	}
}

func TestUnsafeCoversAreRefused(t *testing.T) {
	web, svc, store := setup(t)
	ctx := context.Background()
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Error("another host was called") }))
	defer other.Close()
	web.files["/v1/stations.json"] = list(entry("a", other.URL+"/a.webp"), entry("b", "covers/b.svg"), entry("c", "covers/c.webp"))
	web.files["/v1/covers/b.svg"] = "<svg/>"
	web.files["/v1/covers/c.webp"] = webp + strings.Repeat("x", maxCoverBytes)
	if err := svc.SyncNow(ctx); err != nil {
		t.Fatal(err)
	}
	all, _ := store.Radio.List(ctx)
	for _, st := range all {
		if st.CoverArt != "" {
			t.Errorf("%s: cover %q accepted", st.Name, st.CoverArt)
		}
	}
}
