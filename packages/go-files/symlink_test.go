package files

import (
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSymbolicLinks(t *testing.T) {
	local, path := store(t, 0)
	link := filepath.Join(path, key)
	if err := os.Symlink("hidden", link); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(path, "hidden"), []byte("hidden"), 0600); err != nil {
		t.Fatal(err)
	}
	checkLink(t, local)
	if _, err := local.Put(t.Context(), key, strings.NewReader("new")); err != ErrExists {
		t.Fatal(err)
	}
	if _, err := local.Get(t.Context(), key, io.Discard); err != ErrUnavailable {
		t.Fatal(err)
	}
}
