package files

import (
	"errors"
	"os"
	"path/filepath"
)

// OpenLocal opens or creates a private directory under an existing trusted
// parent. A zero limit selects DefaultLimit.
func OpenLocal(dir string, maxBytes int64) (*Local, error) {
	if !filepath.IsAbs(dir) || filepath.Clean(dir) != dir || maxBytes < 0 {
		return nil, ErrUnavailable
	}
	if maxBytes == 0 {
		maxBytes = DefaultLimit
	}
	if filepath.Dir(dir) == dir {
		return nil, ErrUnavailable
	}
	parent, err := filepath.EvalSymlinks(filepath.Dir(dir))
	if err != nil || parent != filepath.Dir(dir) {
		return nil, ErrUnavailable
	}
	if err := os.Mkdir(dir, 0700); err != nil && !errors.Is(err, os.ErrExist) {
		return nil, ErrUnavailable
	}
	return openDirectory(dir, maxBytes)
}
