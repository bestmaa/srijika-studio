package queue

import (
	"context"
	"errors"
	"time"
)

func poll[T any](ctx context.Context, q Queue[T], retryMS int64, handler Handler[T]) error {
	for ctx.Err() == nil {
		lease, err := q.Claim(ctx)
		if errors.Is(err, ErrEmpty) {
			select {
			case <-ctx.Done():
			case <-time.After(10 * time.Millisecond):
			}
			continue
		}
		if err != nil && ctx.Err() != nil {
			return nil
		}
		if err != nil {
			return ErrUnavailable
		}
		if err = deliver(ctx, q, lease, retryMS, handler); err != nil && !errors.Is(err, ErrStale) {
			return ErrUnavailable
		}
	}
	return nil
}
