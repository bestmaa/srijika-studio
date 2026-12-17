package queue

import "context"

func invoke[T any](ctx context.Context, handler Handler[T], lease Lease[T]) (err error) {
	defer func() {
		if recover() != nil {
			err = ErrUnavailable
		}
	}()
	return handler(ctx, lease.ID, lease.Payload)
}
