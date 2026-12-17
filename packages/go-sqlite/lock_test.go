package sqlite

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
)

func TestOwnership(t *testing.T) {
	root := project(t)
	path := filepath.Join(root, localDir, "owner.lock")
	db := opened(t, root)
	if _, err := Open(t.Context(), root, postgres.Settings{}); err != storage.ErrBusy {
		t.Fatal(err)
	}
	db.Close()
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatal("lock retained")
	}
	db = opened(t, root)
	check(t, os.Rename(path, path+".old"))
	write(t, path, "other")
	db.Close()
	data, err := os.ReadFile(path)
	if err != nil || string(data) != "other" {
		t.Fatal(err)
	}
}
