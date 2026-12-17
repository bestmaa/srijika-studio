package main

import (
	"io"
	"os"
	"unicode/utf8"
)

func readAsset(dir, name string) ([]byte, error) {
	path, info, err := validFile(dir, name)
	if err != nil || name == "admin.json" && info.Size() > 4096 {
		return nil, invalidDist
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, invalidDist
	}
	defer f.Close()
	live, err := f.Stat()
	if err != nil || !os.SameFile(info, live) {
		return nil, invalidDist
	}
	data, err := io.ReadAll(io.LimitReader(f, info.Size()+1))
	if err != nil || int64(len(data)) != info.Size() || !utf8.Valid(data) {
		return nil, invalidDist
	}
	return data, nil
}
