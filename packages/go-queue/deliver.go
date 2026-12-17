package queue

import (
	"context"
	"time"
)

func deliver[T any](parent context.Context, q Queue[T], lease Lease[T], delay int64, handler Handler[T]) error {
	until := time.UnixMilli(min(lease.DeadlineMS, lease.UntilMS))
	ctx, stop := context.WithDeadline(context.WithoutCancel(parent), until)
	defer stop()
	if ctx.Err() != nil {
		return nil
	}
	failed := invoke(ctx, handler, lease) != nil
	if ctx.Err() != nil {
		return nil
	}
	if failed {
		return q.Retry(ctx, lease.Token, delay)
	}
	return q.Ack(ctx, lease.Token)
}
