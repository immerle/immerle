package ondemand

import "testing"

func TestSanitizeAndSuffix(t *testing.T) {
	for in, want := range map[string]string{"..": "_", ".": "_", " .. ": "_", "a/b": "a_b", "": "Unknown"} {
		if got := SanitizeName(in); got != want {
			t.Errorf("SanitizeName(%q)=%q want %q", in, got, want)
		}
	}
	for in, want := range map[string]string{"flac": "flac", "": "mp3", "x/../../a": "mp3", "mp3.sh": "mp3", "toolong": "mp3"} {
		if got := safeSuffix(in); got != want {
			t.Errorf("safeSuffix(%q)=%q want %q", in, got, want)
		}
	}
}
