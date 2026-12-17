package sqlite

import (
	"context"
	"errors"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func classify(err error) error {
	var fault storage.Fault

	switch {
	case err == nil:
		return nil
	case errors.As(err, &fault):
		return fault

	case errors.Is(err, context.Canceled):
		return storage.ErrCancelled
	case errors.Is(err, context.DeadlineExceeded):
		return storage.ErrTimeout
	default:
		return driverError(err)
	}
}

func outcome(ctx context.Context, err error) error {
	if ctx.Err() != nil {
		return classify(ctx.Err())
	}
	return classify(err)
}
