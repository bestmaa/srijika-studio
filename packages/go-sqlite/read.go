package sqlite

import (
	"io"
	"os"
	"path/filepath"
	"unicode/utf8"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func read(root, name string, limit int64) ([]byte, error) {
	path := filepath.Join(root, name)
	if !regular(path, false) {
		return nil, storage.ErrConfiguration
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, storage.ErrConfiguration
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil || int64(len(data)) > limit || !utf8.Valid(data) {
		return nil, storage.ErrConfiguration
	}
	return data, nil
}
