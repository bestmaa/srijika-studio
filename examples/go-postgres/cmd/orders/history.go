package main

import (
	"io"
	"os"
	"path/filepath"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func historyFile(path string) ([]storage.Migration, error) {
	info, err := os.Lstat(path)
	if !filepath.IsAbs(path) || err != nil || !info.Mode().IsRegular() || info.Size() > maxPin {
		return nil, historyError
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, historyError
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !os.SameFile(info, opened) {
		return nil, historyError
	}
	data, err := io.ReadAll(io.LimitReader(file, maxPin+1))
	if err != nil || int64(len(data)) != info.Size() {
		return nil, historyError
	}
	return parseHistory(data)
}
