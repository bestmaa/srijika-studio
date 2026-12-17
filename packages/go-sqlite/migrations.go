package sqlite

import (
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func migrationFiles(root string) (string, []os.DirEntry, error) {
	dir, err := directory(filepath.Join(root, "migrations", "srijika"))
	if err != nil {
		return "", nil, err
	}
	files, err := os.ReadDir(dir)
	files = slices.DeleteFunc(files, func(e os.DirEntry) bool { return strings.HasPrefix(e.Name(), ".pending-") })
	return dir, files, err
}

func historyFault(err error) error {
	if err == storage.ErrDatabase {
		return storage.ErrDrift
	}
	return err
}
