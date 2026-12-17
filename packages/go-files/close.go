package files

import (
	"context"
	"os"
)

// Keep the staging directory open for cleanup even if the source calls Close.
func (l *Local) stagingRoot(ctx context.Context, key string) (*os.Root, error) {
	if err := l.check(ctx, key); err != nil {
		return nil, err
	}
	dir, err := l.root.OpenRoot(".")
	if err != nil {
		return nil, ErrUnavailable
	}
	return dir, nil
}

// Close prevents new operations and publication of pending writes.
// Reads that already hold an open file can finish.
func (l *Local) Close() error {
	if l.root != nil && l.root.Close() != nil {
		return ErrUnavailable
	}
	return nil
}
