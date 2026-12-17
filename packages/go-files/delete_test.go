package files

import (
	"context"
	"strings"
	"testing"
)

func TestCancelledDelete(t *testing.T) {
	local, _ := store(t, 0)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	if _, err := local.Put(ctx, key, strings.NewReader("keep")); err != nil {
		t.Fatal(err)
	}
	if _, err := local.Get(ctx, key, writer(func([]byte) (int, error) { return 0, nil })); err != ErrUnavailable {
		t.Fatal(err)
	}
	cancel()
	if err := local.Delete(ctx, key); err != ErrCancelled {
		t.Fatal(err)
	}
	if _, err := local.Stat(t.Context(), key); err != nil {
		t.Fatal(err)
	}
}
