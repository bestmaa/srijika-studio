package files

import (
	"os"
	"path/filepath"
	"testing"
)

func TestHardLinkRejected(t *testing.T) {
	local, path := store(t, 0)
	source := filepath.Join(t.TempDir(), "private")
	if err := os.WriteFile(source, []byte("private"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Link(source, filepath.Join(path, key)); err != nil {
		t.Fatal(err)
	}
	checkLink(t, local)
}

func TestRelativeDirectoryRejected(t *testing.T) {
	if _, err := OpenLocal(".", 0); err != ErrUnavailable {
		t.Fatal(err)
	}
}
