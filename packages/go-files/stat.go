package files

import (
	"context"
	"errors"
	"os"
)

func (l *Local) object(ctx context.Context, key string) (os.FileInfo, error) {
	if err := l.check(ctx, key); err != nil {
		return nil, err
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	info, err := l.root.Lstat(key)
	if errors.Is(err, os.ErrNotExist) {
		return nil, ErrMissing
	}
	if err != nil || !privateObject(info) {
		return nil, ErrUnavailable
	}
	return info, nil
}

func (l *Local) Stat(ctx context.Context, key string) (Metadata, error) {
	info, err := l.readable(ctx, key)
	if err != nil {
		return Metadata{}, err
	}
	return Metadata{Size: info.Size()}, nil
}
