package scanner

import (
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"go.senan.xyz/taglib"
)

// Tag writing goes through TagLib compiled to WASM (go.senan.xyz/taglib), so
// the server stays CGO-free. The library compiles its runtime once, lazily, on
// the first call.

// Reasons a track's tags can't be written into its file (TagsWritable).
const (
	TagsRemote      = "remote"             // not downloaded: no local file
	TagsUnsupported = "unsupported_format" // TagLib can't write this container
	TagsReadOnly    = "read_only"          // permissions or a read-only mount
	TagsMissing     = "missing"            // the file is gone from disk
	TagsWriteFailed = "write_failed"       // TagLib refused the file (e.g. corrupt)
)

// TagEdit is the set of tags the admin editor can change.
type TagEdit struct {
	Title, Artist, Album, AlbumArtist, Genre string
	Year, TrackNo, DiscNo                    int
}

// TagsWritable reports whether WriteTags can rewrite the file at path, and if
// not, why (one of the Tags* reasons).
func TagsWritable(path string) (bool, string) {
	if path == "" {
		return false, TagsRemote
	}
	// Raw ADTS .aac has no tag container TagLib can write.
	if _, ok := IsAudioFile(path); !ok || strings.EqualFold(filepath.Ext(path), ".aac") {
		return false, TagsUnsupported
	}
	f, err := os.OpenFile(path, os.O_WRONLY, 0)
	switch {
	case err == nil:
		_ = f.Close()
		return true, ""
	case errors.Is(err, os.ErrNotExist):
		return false, TagsMissing
	default: // EACCES, EROFS (read-only mount), ...
		return false, TagsReadOnly
	}
}

// WriteTags writes the fields of next that differ from prev into the file, so
// untouched tags keep their exact form (e.g. "3/12" track numbers). A changed
// artist or album drops the now-stale MusicBrainz ids: the scanner matches
// those before names, and would otherwise re-link the track to its old album.
func WriteTags(path string, prev, next TagEdit) error {
	tags := map[string][]string{}
	set := func(key, old, val string) {
		if old != val {
			tags[key] = []string{val} // "" erases the tag
		}
	}
	num := func(n int) string {
		if n <= 0 {
			return ""
		}
		return strconv.Itoa(n)
	}
	set(taglib.Title, prev.Title, next.Title)
	set(taglib.Artist, prev.Artist, next.Artist)
	set(taglib.Album, prev.Album, next.Album)
	set(taglib.AlbumArtist, prev.AlbumArtist, next.AlbumArtist)
	set(taglib.Genre, prev.Genre, next.Genre)
	set(taglib.Date, num(prev.Year), num(next.Year))
	set(taglib.TrackNumber, num(prev.TrackNo), num(next.TrackNo))
	set(taglib.DiscNumber, num(prev.DiscNo), num(next.DiscNo))
	if prev.Artist != next.Artist || prev.AlbumArtist != next.AlbumArtist {
		tags[taglib.MusicBrainzArtistID] = []string{""}
		tags[taglib.MusicBrainzAlbumArtistID] = []string{""}
	}
	if prev.Album != next.Album || prev.AlbumArtist != next.AlbumArtist {
		tags[taglib.MusicBrainzAlbumID] = []string{""}
	}
	if len(tags) == 0 {
		return nil
	}
	return taglib.WriteTags(path, tags, 0)
}

// WriteCover embeds image as the file's front cover.
func WriteCover(path string, image []byte) error {
	return taglib.WriteImage(path, image)
}
