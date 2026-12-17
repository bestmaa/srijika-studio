package files

import (
	"io"
	"testing"
)

func TestReadBeforePublish(t *testing.T) {
	local, _ := store(t, 0)
	ctx := t.Context()
	reads := 0
	source := reader(func(p []byte) (int, error) {
		reads++
		if len(p) > ChunkSize {
			t.Fatal(len(p))
		}
		if reads == 1 {
			return len(p), nil
		}
		if _, err := local.Stat(ctx, key); err != ErrMissing {
			t.Fatal(err)
		}
		return 9, io.EOF
	})
	meta, err := local.Put(ctx, key, source)
	if err != nil || meta.Size != ChunkSize+9 {
		t.Fatal(meta, err)
	}
}
