// Package identity provides an optional local account and session service.
package identity

import (
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"os"
	"path/filepath"
)

func New(db storage.Database, c Config) (*Local, error) {
	if db == nil || c.Directory == "" {
		return nil, storage.ErrConfiguration
	}
	root, err := filepath.EvalSymlinks(c.Directory)
	if err != nil {
		return nil, storage.ErrConfiguration
	}
	path, err := filepath.Abs(root)
	if err != nil {
		return nil, storage.ErrConfiguration
	}
	if info, err := os.Stat(path); err != nil || !info.IsDir() {
		return nil, storage.ErrConfiguration
	}
	return &Local{append([]string(nil), c.Routes...), db, path, c.Origin, c.Admin, c.LocalHTTP}, nil
}
