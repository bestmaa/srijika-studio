package sqlite

import (
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
	"os"
	"path/filepath"
	"testing"
)

func rejected(t *testing.T, root string, want error) {
	t.Helper()
	if db, err := Open(t.Context(), root, postgres.Settings{}); err != want || db != nil {
		t.Fatal(db, err)
	}
	if _, err := os.Lstat(filepath.Join(root, localDir, "owner.lock")); !os.IsNotExist(err) {
		t.Fatal("leaked lock")
	}
}

func TestMigrationDrift(t *testing.T) {
	root := project(t)
	dir := filepath.Join(root, migrationDir)
	for _, name := range []string{"schema.json", "up.sql", "sqlite.sql"} {
		data, err := os.ReadFile(filepath.Join(dir, name))
		check(t, err)
		write(t, filepath.Join(dir, name), string(data)+"\n")
		rejected(t, root, storage.ErrDrift)
		write(t, filepath.Join(dir, name), string(data))
	}
}
