package files

import (
	"context"
	"io"
	"os"
)

func (l *Local) Get(ctx context.Context, key string, dst io.Writer) (Metadata, error) {
	info, err := l.readable(ctx, key)
	if err != nil {
		return Metadata{}, err
	}
	f, err := l.root.Open(key)
	if err != nil {
		return Metadata{}, ErrUnavailable
	}
	defer f.Close()
	opened, err := f.Stat()
	if err != nil || !os.SameFile(opened, info) || !privateObject(opened) {
		return Metadata{}, ErrUnavailable
	}
	meta, err := Transfer(ctx, dst, f, info.Size())
	if err == nil && meta.Size != info.Size() {
		return Metadata{}, ErrUnavailable
	}
	return meta, err
}
