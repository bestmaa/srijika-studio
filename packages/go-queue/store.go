package queue

import (
	"cmp"
	"sync"
)

type Store[T any] struct {
	mu     sync.Mutex
	config Config
	rows   []entry
	disk   *snapshot
	closed bool
}

// New creates an in-memory store. Zero values select four workers and 30 seconds.
func New[T any](config Config) (*Store[T], error) {
	config.Concurrency = cmp.Or(config.Concurrency, 4)
	config.LeaseMS = cmp.Or(config.LeaseMS, 30000)
	if config.NowMS == nil {
		config.NowMS = nowMS
	}
	if !config.valid() {
		return nil, ErrInvalid
	}
	return &Store[T]{config: config}, nil
}
