package core

import (
	"context"
	"io"
	"testing"

	"github.com/immerle/immerle/internal/services/ondemand"
	"github.com/immerle/immerle/internal/services/ondemand/providers"
	"github.com/immerle/immerle/internal/testutil"
)

// remoteOnlyProvider always finds one track, and counts how often it is asked.
type remoteOnlyProvider struct{ searches int }

func (p *remoteOnlyProvider) Name() string       { return "remote" }
func (p *remoteOnlyProvider) MaxQuality() string { return "test" }
func (p *remoteOnlyProvider) Search(context.Context, string, int) ([]providers.Result, error) {
	p.searches++
	return []providers.Result{{ProviderTrackID: "t1", Title: "Song", Artist: "Artist"}}, nil
}
func (p *remoteOnlyProvider) Resolve(_ context.Context, id string) (providers.Result, error) {
	return providers.Result{ProviderTrackID: id}, nil
}
func (p *remoteOnlyProvider) Download(context.Context, string, io.Writer) error { return nil }

func TestSearchLocalNeverAsksProviders(t *testing.T) {
	store := testutil.NewStore(t)
	provider := &remoteOnlyProvider{}
	registry := ondemand.NewProviderRegistry()
	registry.Register(provider)
	lib := NewLibraryService(store.Catalog, store.Annotations, store.Playlists, ondemand.NewCatalogService(ondemand.CatalogServiceConfig{
		Catalog: store.Catalog, Downloads: store.Downloads, Registry: registry,
		Settings: ondemand.StaticProviderSettings{}, Logger: testutil.NewLogger(),
	}))
	ctx := context.Background()

	local, err := lib.SearchLocal(ctx, "u", "song", 5, 5, 5, 5)
	if err != nil {
		t.Fatal(err)
	}
	if provider.searches != 0 || len(local.Tracks) != 0 {
		t.Fatalf("local search reached the provider (%d calls, %d tracks)", provider.searches, len(local.Tracks))
	}

	all, err := lib.Search(ctx, "u", "song", 5, 5, 5, 5)
	if err != nil {
		t.Fatal(err)
	}
	if len(all.Tracks) != 1 {
		t.Fatalf("full search must still merge provider results, got %+v", all.Tracks)
	}
}
