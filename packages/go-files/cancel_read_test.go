package files

import (
	"context"
	"strings"
	"testing"
)

func TestInterruptRead(t *testing.T) {
	local, _ := store(t, 0)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	data := strings.Repeat("x", 2*ChunkSize)
	if _, err := local.Put(ctx, key, strings.NewReader(data)); err != nil {
		t.Fatal(err)
	}
	written := 0
	stop := writer(func(p []byte) (int, error) {
		written += len(p)
		cancel()
		return len(p), nil
	})
	if _, err := local.Get(ctx, key, stop); err != ErrCancelled || written != ChunkSize {
		t.Fatal(written, err)
	}
	if _, err := local.Stat(t.Context(), key); err != nil {
		t.Fatal(err)
	}
}
