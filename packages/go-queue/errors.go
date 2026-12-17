package queue

import "errors"

var (
	ErrInvalid     = errors.New("invalid queue input")
	ErrConflict    = errors.New("job ID already used with a different payload")
	ErrEmpty       = errors.New("no claimable job")
	ErrMissing     = errors.New("job not found")
	ErrStale       = errors.New("lease no longer valid")
	ErrClosed      = errors.New("queue closed")
	ErrUnavailable = errors.New("queue unavailable")
)
