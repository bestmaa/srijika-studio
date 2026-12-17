package queue

import "context"

type Handler[T any] func(ctx context.Context, id string, payload T) error

// Run stops claiming when ctx is cancelled. Already accepted work drains
// cooperatively until its own deadline. Handlers must respect cancellation.
func Run[T any](ctx context.Context, q Queue[T], workers int, retryMS int64, handler Handler[T]) error {
	if q == nil || handler == nil || workers < 1 || workers > maxWorkers || retryMS < 0 || retryMS > maxDelayMS {
		return ErrInvalid
	}
	workerCtx, stop := context.WithCancel(ctx)
	defer stop()
	done := make(chan error, workers)
	for i := 0; i < workers; i++ {
		go func() { done <- poll(workerCtx, q, retryMS, handler) }()
	}
	var first error
	for i := 0; i < workers; i++ {
		if err := <-done; err != nil && first == nil {
			first = err
			stop()
		}
	}
	return first
}
