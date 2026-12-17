package storage

import (
	"context"
	"errors"
)

// Status classifies errors without sending driver messages to API clients.
func Status(err error) int {
	switch {
	case err == nil:
		return 200
	case errors.Is(err, ErrInvalid):
		return 400
	case errors.Is(err, ErrMissing):
		return 404
	case errors.Is(err, ErrDenied):
		return 403
	case errors.Is(err, ErrUnique), errors.Is(err, ErrCheck), errors.Is(err, ErrForeignKey):
		return 409
	case errors.Is(err, ErrBusy), errors.Is(err, ErrClosed), errors.Is(err, ErrUnavailable):
		return 503
	case errors.Is(err, ErrTimeout), errors.Is(err, ErrCancelled),
		errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
		return 504
	default:
		return 500
	}
}
