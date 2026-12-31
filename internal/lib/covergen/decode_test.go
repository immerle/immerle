package covergen

import (
	"bytes"
	"context"
	"encoding/binary"
	"hash/crc32"
	"image"
	"image/png"
	"testing"
)

func TestDecodeImageRefusesHugeDimensions(t *testing.T) {
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 4, 4))); err != nil {
		t.Fatal(err)
	}
	data := buf.Bytes()
	if _, err := DecodeImage(data); err != nil {
		t.Fatalf("small image refused: %v", err)
	}
	// Rewrite the PNG header to declare 60000x60000 (IHDR: data at 16, CRC at 29).
	binary.BigEndian.PutUint32(data[16:], 60000)
	binary.BigEndian.PutUint32(data[20:], 60000)
	binary.BigEndian.PutUint32(data[29:], crc32.ChecksumIEEE(data[12:29]))
	if _, err := DecodeImage(data); err == nil {
		t.Fatal("huge image accepted")
	}
}

func TestFetchEmojiRefusesPaths(t *testing.T) {
	for _, cp := range []string{"../../../npm/x/y", "1f30d?x", "1f30d/..", ""} {
		if codepointPattern.MatchString(cp) {
			t.Errorf("codepoint %q accepted", cp)
		}
		if _, err := FetchEmoji(context.Background(), cp); err == nil {
			t.Errorf("FetchEmoji(%q) did not fail", cp)
		}
	}
}
