package queue

import "context"

func (s *Store[T]) Ack(ctx context.Context, token string) error {
	return s.finish(ctx, token, func(e *entry, _ int64) { e.release(Done) })
}

func (s *Store[T]) Retry(ctx context.Context, token string, delayMS int64) error {
	if delayMS < 0 || delayMS > maxDelayMS {
		return ErrInvalid
	}
	return s.finish(ctx, token, func(e *entry, now int64) {
		e.release(Pending)
		if e.Attempts >= e.MaxAttempts {
			e.release(Exhausted)
			return
		}
		e.ReadyMS = now + delayMS
		e.refresh(now)
	})
}
