package files

import (
	"os"
	"path/filepath"
	"testing"
)

func TestDirectoryPolicy(t *testing.T) {
	_, path := store(t, 0)
	alias := filepath.Join(t.TempDir(), "alias")
	if err := os.Symlink(path, alias); err != nil {
		t.Skip(err)
	}
	if _, err := OpenLocal(alias, 0); err != ErrUnavailable {
		t.Fatal(err)
	}
	if _, err := OpenLocal(filepath.Join(alias, "child"), 0); err != ErrUnavailable {
		t.Fatal(err)
	}
	if err := os.Chmod(path, 0755); err != nil {
		t.Fatal(err)
	}
	if _, err := OpenLocal(path, 0); err != ErrUnavailable {
		t.Fatal("public root accepted")
	}
}
