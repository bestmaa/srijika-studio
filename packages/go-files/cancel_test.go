package files

import (
	"context"
	"testing"
)

type reader func([]byte) (int, error)

func (r reader) Read(p []byte) (int, error) { return r(p) }

func TestInterruptWrite(t *testing.T) {
	local, path := store(t, 0)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	reads := 0
	source := reader(func(b []byte) (int, error) {
		reads++
		if reads == 2 {
			cancel()
		}
		return len(b), nil
	})
	if _, err := local.Put(ctx, key, source); err != ErrCancelled || reads != 2 {
		t.Fatal(reads, err)
	}
	empty(t, path)
}
