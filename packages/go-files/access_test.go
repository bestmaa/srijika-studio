package files

import (
	"io"
	"strings"
	"testing"
)

func TestReadLimit(t *testing.T) {
	local, path := store(t, 0)
	if _, err := local.Put(t.Context(), key, strings.NewReader("example")); err != nil {
		t.Fatal(err)
	}
	smaller, err := OpenLocal(path, 3)
	if err != nil {
		t.Fatal(err)
	}
	defer smaller.Close()
	if _, err = smaller.Get(t.Context(), key, io.Discard); err != ErrSize {
		t.Fatal(err)
	}
	if err = smaller.Delete(t.Context(), key); err != nil {
		t.Fatal(err)
	}
}
