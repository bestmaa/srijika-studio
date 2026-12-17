package files

import (
	"io"
	"os"
	"testing"
)

func TestDirectoryReplaced(t *testing.T) {
	local, path := store(t, 0)
	original := path + ".original"
	source := reader(func(buf []byte) (int, error) {
		if err := os.Rename(path, original); err != nil {
			t.Fatal(err)
		}
		if err := os.Mkdir(path, 0700); err != nil {
			t.Fatal(err)
		}
		return copy(buf, "data"), io.EOF
	})
	if _, err := local.Put(t.Context(), key, source); err != ErrUnavailable {
		t.Fatal(err)
	}
	empty(t, path)
	empty(t, original)
}
