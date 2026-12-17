package files

import "errors"

// Status maps errors without forwarding provider details to clients.
func Status(err error) int {
	switch {
	case err == nil:
		return 200
	case errors.Is(err, ErrInvalid):
		return 400
	case errors.Is(err, ErrDenied):
		return 403
	case errors.Is(err, ErrMissing):
		return 404
	case errors.Is(err, ErrExists):
		return 409
	case errors.Is(err, ErrSize):
		return 413
	case cancelled(err):
		return 499
	default:
		return 503
	}
}
