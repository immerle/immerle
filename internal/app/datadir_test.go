package app

import (
	"errors"
	"os"
	"strings"
	"testing"
)

func TestExplainDataDir(t *testing.T) {
	cause := errors.New("unable to open database file")

	dir := t.TempDir()
	if got := explainDataDir(dir, cause); got != cause {
		t.Fatalf("writable dir: error should be unchanged, got %v", got)
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 0 {
		t.Fatalf("probe file left behind: %v", entries)
	}

	if os.Getuid() <= 0 {
		t.Skip("needs an unprivileged Unix user")
	}
	if err := os.Chmod(dir, 0o555); err != nil {
		t.Fatal(err)
	}
	got := explainDataDir(dir, cause)
	if !errors.Is(got, cause) || !strings.Contains(got.Error(), "chown -R") || !strings.Contains(got.Error(), dir) {
		t.Fatalf("read-only dir: want the cause plus the fix, got %v", got)
	}
}
