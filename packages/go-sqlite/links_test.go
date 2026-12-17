package sqlite

import (
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"os"
	"path/filepath"
	"testing"
)

func TestNoLinksOrCreation(t *testing.T) {
	root := project(t)
	path := filepath.Join(root, localDir, "data.sqlite")
	check(t, os.Rename(path, path+".file"))
	rejected(t, root, storage.ErrConfiguration)
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("database created")
	}
	if err := os.Symlink(path+".file", path); err != nil {
		t.Skip(err)
	}
	rejected(t, root, storage.ErrConfiguration)
	check(t, os.Remove(path))
	check(t, os.Rename(path+".file", path))
	for _, suffix := range []string{"-wal", "-shm", "-journal"} {
		check(t, os.Symlink(path, path+suffix))
		rejected(t, root, storage.ErrConfiguration)
		check(t, os.Remove(path+suffix))
	}
}
