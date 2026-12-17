package queue

import (
	"errors"
	"os"
	"path/filepath"
)

func directory(path string) (*os.Root, error) {
	parent := filepath.Dir(path)
	if !filepath.IsAbs(path) || filepath.Clean(path) != path || parent == path {
		return nil, ErrInvalid
	}
	if real, err := filepath.EvalSymlinks(parent); err != nil || real != parent {
		return nil, ErrUnavailable
	}
	if err := os.Mkdir(path, 0700); err != nil && !errors.Is(err, os.ErrExist) {
		return nil, ErrUnavailable
	}
	info, err := os.Lstat(path)
	if err != nil || !info.IsDir() || info.Mode().Perm() != 0700 {
		return nil, ErrUnavailable
	}
	root, err := os.OpenRoot(path)
	if err != nil {
		return nil, ErrUnavailable
	}
	return root, nil
}
