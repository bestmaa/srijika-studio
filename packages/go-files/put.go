package files

import (
	"context"
	"crypto/rand"
	"io"
	"os"
)

func (l *Local) Put(ctx context.Context, key string, src io.Reader) (Metadata, error) {
	dir, err := l.stagingRoot(ctx, key)
	if err != nil {
		return Metadata{}, err
	}
	defer dir.Close()
	stage := ".upload-" + rand.Text()
	f, err := dir.OpenFile(stage, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return Metadata{}, ErrUnavailable
	}
	return l.stage(ctx, dir, f, stage, key, src)
}
