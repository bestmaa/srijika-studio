package sqlite

import (
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"os"
	"path/filepath"
	"testing"
)

func TestPendingAndMissing(t *testing.T) {
	root := project(t)
	path := filepath.Join(root, "migrations/srijika")
	check(t, os.Mkdir(filepath.Join(path, ".pending-work"), 0700))
	opened(t, root).Close()
	check(t, os.CopyFS(filepath.Join(path, "000002"), os.DirFS(filepath.Join(root, migrationDir))))
	rejected(t, root, storage.ErrDrift)
	check(t, os.Remove(filepath.Join(path, "000002", "sqlite.sql")))
	rejected(t, root, storage.ErrDrift)
	check(t, os.Rename(filepath.Join(path, "000002"), filepath.Join(path, "000003")))
	rejected(t, root, storage.ErrDrift)
}
