package sqlite

import (
	"os"
	"path/filepath"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func directory(name string) (string, error) {
	path, err := filepath.Abs(name)
	if err == nil {
		real, err := filepath.EvalSymlinks(path)
		info, stat := os.Lstat(path)
		if err == nil && real == path && stat == nil && info.IsDir() {
			return path, nil
		}
	}
	return "", storage.ErrConfiguration
}

func regular(path string, optional bool) bool {
	info, err := os.Lstat(path)
	if optional && os.IsNotExist(err) {
		return true
	}
	real, resolve := filepath.EvalSymlinks(path)
	return err == nil && info.Mode().IsRegular() && resolve == nil && real == path
}
