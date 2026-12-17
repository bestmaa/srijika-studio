package files

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPrivateDirectory(t *testing.T) {
	local, path := store(t, 0)
	if _, err := local.Put(t.Context(), key, strings.NewReader("private")); err != nil {
		t.Fatal(err)
	}
	for name, mode := range map[string]os.FileMode{path: 0700, filepath.Join(path, key): 0600} {
		info, err := os.Lstat(name)
		if err != nil || info.Mode().Perm() != mode {
			t.Fatal(err)
		}
	}
	if err := local.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := local.Stat(t.Context(), key); err != ErrUnavailable {
		t.Fatal(err)
	}
}
