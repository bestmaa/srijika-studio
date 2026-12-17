package files

import (
	"context"
	"errors"
	"os"
)

func (l *Local) Delete(ctx context.Context, key string) error {
	_, err := l.object(ctx, key)
	if err == ErrMissing {
		return nil
	}
	if err != nil {
		return err
	}
	if ctx.Err() != nil {
		return ErrCancelled
	}
	if err := l.root.Remove(key); err != nil && !errors.Is(err, os.ErrNotExist) {
		return ErrUnavailable
	}
	return nil
}
