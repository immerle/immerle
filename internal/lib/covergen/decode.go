package covergen

import (
	"bytes"
	"fmt"
	"image"
)

// maxDecodePixels caps the images decoded in memory: a small file can declare
// huge dimensions.
const maxDecodePixels = 50_000_000

// DecodeImage decodes an untrusted image, refusing oversized dimensions before
// allocating anything.
func DecodeImage(data []byte) (image.Image, error) {
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	if int64(cfg.Width)*int64(cfg.Height) > maxDecodePixels {
		return nil, fmt.Errorf("covergen: image too large: %dx%d", cfg.Width, cfg.Height)
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	return img, err
}
