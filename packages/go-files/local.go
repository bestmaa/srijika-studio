package files

import (
	"context"
	"os"
	"sync"
)

type Local struct {
	mu    sync.Mutex // Covers publication and temporary link removal, never user I/O.
	root  *os.Root
	limit int64
}

var _ Provider = (*Local)(nil)

func (l *Local) check(ctx context.Context, key string) error {
	if err := ValidateKey(key); err != nil {
		return err
	}
	if ctx.Err() != nil {
		return ErrCancelled
	}
	if !l.privateRoot() {
		return ErrUnavailable
	}
	return nil
}
