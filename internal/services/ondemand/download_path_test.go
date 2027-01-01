package ondemand

import (
	"context"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/immerle/immerle/internal/services/ondemand/providers"
	"github.com/immerle/immerle/internal/services/scanner"
	"github.com/immerle/immerle/internal/testutil"
)

// assertDownloadStaysInLibrary downloads one track described by res and fails
// if any file lands outside the download directory. ffmpeg is deliberately
// missing, so the raw provider bytes are kept: the worst case.
func assertDownloadStaysInLibrary(t *testing.T, res providers.Result) {
	t.Helper()
	store := testutil.NewStore(t)
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	root := t.TempDir()
	downloadDir := filepath.Join(root, "data", "library")
	src := filepath.Join(t.TempDir(), "provider.bin")
	if err := os.WriteFile(src, []byte("raw provider bytes"), 0o644); err != nil {
		t.Fatal(err)
	}

	res.ProviderTrackID = "t1"
	registry := NewProviderRegistry()
	registry.Register(&fileProvider{name: "files", path: src, res: res})
	svc := NewCatalogService(CatalogServiceConfig{
		Catalog:     store.Catalog,
		Downloads:   store.Downloads,
		Registry:    registry,
		Scanner:     scanner.New(store.Catalog, store.Genres, scanner.NewExtractor("ffprobe"), t.TempDir(), logger),
		Settings:    StaticProviderSettings{AutoDownload: true},
		DownloadDir: downloadDir,
		FFmpegPath:  filepath.Join(root, "missing-ffmpeg"),
		Logger:      logger,
	})
	// Scanning the raw bytes may fail; the file is written before that.
	_, _, _, _ = svc.Resolve(context.Background(), "user-1", encodeRemoteID("files", "t1"))

	var written []string
	_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err == nil && d.Type().IsRegular() {
			written = append(written, p)
		}
		return nil
	})
	if len(written) == 0 {
		t.Fatal("nothing was downloaded")
	}
	for _, p := range written {
		if !strings.HasPrefix(p, downloadDir+string(os.PathSeparator)) {
			t.Errorf("file written outside the download directory: %s", p)
		}
	}
}

func TestDownloadSuffixStaysInLibrary(t *testing.T) {
	// Five ".." climb from data/library/A/B/T.mp3 back to the temp root.
	evil := "mp3/../../../../../escaped.mp3"
	assertDownloadStaysInLibrary(t, providers.Result{Title: "T", Artist: "A", Album: "B", Suffix: evil})

	// Streaming reads the suffix through PendingDownload.
	if got := (&PendingDownload{Meta: providers.Result{Suffix: evil}}).Suffix(); got != "mp3" {
		t.Errorf("PendingDownload.Suffix() = %q, want mp3", got)
	}
	// destPath refuses an escaping path on its own.
	svc := &CatalogService{state: &catalogServiceState{downloadDir: "/data/library"}}
	if p, err := svc.destPath(providers.Result{Title: "T"}, evil); err == nil {
		t.Errorf("destPath accepted %s", p)
	}
}

func TestDownloadDotNamesStayInLibrary(t *testing.T) {
	assertDownloadStaysInLibrary(t, providers.Result{Title: "..", Artist: "..", Album: "..", Suffix: "mp3"})
}
