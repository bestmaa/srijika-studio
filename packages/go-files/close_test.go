package files

import (
	"io"
	"testing"
)

func TestCloseDuringReadOfUpload(t *testing.T) {
	local, path := store(t, 0)
	source := reader(func(p []byte) (int, error) {
		if err := local.Close(); err != nil {
			t.Fatal(err)
		}
		return copy(p, "data"), io.EOF
	})
	if _, err := local.Put(t.Context(), key, source); err != ErrUnavailable {
		t.Fatal(err)
	}
	empty(t, path)
}
