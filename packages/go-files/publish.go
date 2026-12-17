package files

import (
	"context"
	"io"
	"os"
)

func (l *Local) write(ctx context.Context, f *os.File, src io.Reader) (meta Metadata, info os.FileInfo, err error) {
	defer func() {
		if f.Close() != nil && err == nil {
			err = ErrUnavailable
		}
	}()
	meta, err = Transfer(ctx, f, src, l.limit)
	if err != nil {
		return Metadata{}, nil, err
	}
	info, err = f.Stat()
	if err != nil || f.Sync() != nil {
		return Metadata{}, nil, ErrUnavailable
	}
	return meta, info, nil
}
