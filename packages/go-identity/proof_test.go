//go:build unix

package identity

import (
	"os"
	"path/filepath"
	"testing"
)

func TestRejectInstallationDirectoryLink(t *testing.T) {
	local := &Local{dir: t.TempDir(), admin: true}
	storage := t.TempDir()
	dir := filepath.Join(local.dir, ".srijika")
	if err := os.Symlink(storage, dir); err != nil {
		t.Fatal(err)
	}
	if local.ensure() == nil {
		t.Fatal("accepted directory link")
	}
	if files, err := os.ReadDir(storage); err != nil || len(files) != 0 {
		t.Fatal("unexpected installation write")
	}
}
