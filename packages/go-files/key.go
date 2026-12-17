package files

import (
	"context"
	"errors"
	"regexp"
)

var canonical = regexp.MustCompile("^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")

func ValidateKey(key string) error {
	if !canonical.MatchString(key) {
		return ErrInvalid
	}
	return nil
}

func cancelled(err error) bool {
	return errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) || errors.Is(err, ErrCancelled)
}

func transferError(ctx context.Context, err error) error {
	if ctx.Err() != nil || cancelled(err) {
		return ErrCancelled
	}
	return ErrUnavailable
}
