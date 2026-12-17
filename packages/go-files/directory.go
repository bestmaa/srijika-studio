package files

import (
	"context"
	"os"
)

func openDirectory(path string, limit int64) (*Local, error) {
	info, err := os.Lstat(path)
	if err != nil || !info.IsDir() || info.Mode().Perm() != 0700 {
		return nil, ErrUnavailable
	}
	root, err := os.OpenRoot(path)
	if err != nil {
		return nil, ErrUnavailable
	}
	opened, err := root.Stat(".")
	if err != nil || !os.SameFile(opened, info) {
		root.Close()
		return nil, ErrUnavailable
	}
	return &Local{root: root, limit: limit}, nil
}

func (l *Local) readable(ctx context.Context, key string) (os.FileInfo, error) {
	info, err := l.object(ctx, key)
	if err == nil && (info.Size() < 1 || info.Size() > l.limit) {
		return nil, ErrSize
	}
	return info, err
}
