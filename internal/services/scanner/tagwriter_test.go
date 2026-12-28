package scanner

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"testing"

	"github.com/immerle/immerle/internal/testutil"
)

func TestWriteTagsRoundTrip(t *testing.T) {
	for _, ext := range []string{".mp3", ".flac", ".ogg", ".m4a"} {
		t.Run(ext, func(t *testing.T) {
			p := filepath.Join(t.TempDir(), "song"+ext)
			testutil.GenerateAudio(t, p, testutil.AudioTags{
				Title: "Old", Artist: "Old Artist", Album: "Old Album", Genre: "Rock", Year: 1999, Track: 1, Disc: 1, MBID: "mbid-old",
			})
			if ok, why := TagsWritable(p); !ok {
				t.Fatalf("fresh file should be writable, got %q", why)
			}
			prev := TagEdit{Title: "Old", Artist: "Old Artist", Album: "Old Album", AlbumArtist: "Old Artist", Genre: "Rock", Year: 1999, TrackNo: 1, DiscNo: 1}
			next := TagEdit{Title: "Nouveau Titre", Artist: "Björk", Album: "Homogenic", AlbumArtist: "Various Artists", Genre: "Electronic", Year: 1997, TrackNo: 7, DiscNo: 2}
			if err := WriteTags(p, prev, next); err != nil {
				t.Fatal(err)
			}
			md, err := NewExtractor("ffprobe").Extract(context.Background(), p)
			if err != nil {
				t.Fatal(err)
			}
			got := TagEdit{Title: md.Title, Artist: md.Artist, Album: md.Album, AlbumArtist: md.AlbumArtist, Genre: md.Genre, Year: md.Year, TrackNo: md.TrackNo, DiscNo: md.DiscNo}
			if got != next {
				t.Fatalf("read back %+v, want %+v", got, next)
			}

			var img bytes.Buffer
			src := image.NewRGBA(image.Rect(0, 0, 4, 4))
			src.Set(1, 1, color.RGBA{R: 255, A: 255})
			_ = png.Encode(&img, src)
			if err := WriteCover(p, img.Bytes()); err != nil {
				t.Fatal(err)
			}
			md, _ = NewExtractor("ffprobe").Extract(context.Background(), p)
			if !md.HasPicture || !bytes.Equal(md.Picture, img.Bytes()) {
				t.Fatalf("embedded cover not read back (has=%v, %d bytes)", md.HasPicture, len(md.Picture))
			}
		})
	}
}

func TestWriteTagsUnchangedIsNoop(t *testing.T) {
	p := filepath.Join(t.TempDir(), "song.mp3")
	testutil.GenerateAudio(t, p, testutil.AudioTags{Title: "T", Artist: "A", Album: "B"})
	before, _ := os.ReadFile(p)
	e := TagEdit{Title: "T", Artist: "A", Album: "B", AlbumArtist: "A"}
	if err := WriteTags(p, e, e); err != nil {
		t.Fatal(err)
	}
	if after, _ := os.ReadFile(p); !bytes.Equal(before, after) {
		t.Fatal("an edit changing nothing rewrote the file")
	}
}

func TestTagsWritableReasons(t *testing.T) {
	dir := t.TempDir()
	if ok, why := TagsWritable(""); ok || why != TagsRemote {
		t.Fatalf("no path: %v %q", ok, why)
	}
	if ok, why := TagsWritable(filepath.Join(dir, "gone.mp3")); ok || why != TagsMissing {
		t.Fatalf("missing: %v %q", ok, why)
	}
	aac := filepath.Join(dir, "raw.aac")
	_ = os.WriteFile(aac, []byte("x"), 0o644)
	if ok, why := TagsWritable(aac); ok || why != TagsUnsupported {
		t.Fatalf("aac: %v %q", ok, why)
	}
	ro := filepath.Join(dir, "ro.mp3")
	_ = os.WriteFile(ro, []byte("x"), 0o444)
	if os.Geteuid() == 0 {
		t.Skip("root ignores file permissions")
	}
	if ok, why := TagsWritable(ro); ok || why != TagsReadOnly {
		t.Fatalf("read-only: %v %q", ok, why)
	}
}
