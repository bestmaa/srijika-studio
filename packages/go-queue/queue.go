// Package queue provides at-least-once delivery. Keep side effects idempotent
// by Job.ID, never by the short-lived lease token.
package queue

import "context"

type Job[T any] struct {
	ID          string
	Payload     T
	DeadlineMS  int64
	MaxAttempts int
}

type Lease[T any] struct {
	Job[T]
	Token   string
	Attempt int
	UntilMS int64
}

// Queue is the provider boundary. Claim returns ErrEmpty when no work is ready.
type Queue[T any] interface {
	Enqueue(context.Context, Job[T]) error
	Claim(context.Context) (Lease[T], error)
	Ack(ctx context.Context, token string) error
	Retry(ctx context.Context, token string, delayMS int64) error
}
