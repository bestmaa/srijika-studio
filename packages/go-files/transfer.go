package files

import (
	"cmp"
	"context"
	"io"
)

// Transfer checks cancellation between bounded chunks. A blocking stream must
// implement its own deadline. Callers discard partial output on failure.
func Transfer(ctx context.Context, dst io.Writer, src io.Reader, maxBytes int64) (Metadata, error) {
	if maxBytes < 0 || src == nil || dst == nil {
		return Metadata{}, ErrUnavailable
	}
	maxBytes = cmp.Or(maxBytes, DefaultLimit)
	buf := make([]byte, ChunkSize)
	var size int64
	for idle := 0; idle < 100; idle++ {
		n, err := chunk(ctx, dst, src, buf, maxBytes-size)
		size += int64(n)
		if err != nil {
			return completion(size, err)
		}
		if n > 0 {
			idle = -1
		}
	}
	return Metadata{}, ErrUnavailable
}
