package files

import (
	"context"
	"io"
	"os"
)

func (l *Local) stage(ctx context.Context, dir *os.Root, f *os.File, stage, key string, src io.Reader) (Metadata, error) {
	locked := false
	defer func() {
		dir.Remove(stage)
		if locked {
			l.mu.Unlock()
		}
	}()
	meta, info, err := l.write(ctx, f, src)
	if err != nil {
		return Metadata{}, err
	}
	l.mu.Lock()
	locked = true
	if !l.stable(stage, info, meta.Size) {
		return Metadata{}, ErrUnavailable
	}
	if err = l.publish(ctx, stage, key); err != nil {
		return Metadata{}, err
	}
	return meta, nil
}
