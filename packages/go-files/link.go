package files

import (
	"context"
	"errors"
	"os"
)

func (l *Local) publish(ctx context.Context, stage, key string) error {
	if ctx.Err() != nil {
		return ErrCancelled
	}
	// A hard link reserves the final name atomically without replacing a prior object.
	err := l.root.Link(stage, key)
	if errors.Is(err, os.ErrExist) {
		return ErrExists
	}
	if err != nil {
		return ErrUnavailable
	}
	return nil
}
