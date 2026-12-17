package files

import (
	"context"
	"errors"
	"fmt"
	"testing"
)

func TestStatus(t *testing.T) {
	if Status(nil) != 200 {
		t.Fatal("success")
	}
	for cause, status := range map[error]int{
		ErrInvalid: 400, ErrDenied: 403, ErrMissing: 404, ErrExists: 409, ErrSize: 413,
		ErrCancelled: 499, context.Canceled: 499, context.DeadlineExceeded: 499,
		ErrUnavailable: 503, errors.New("private provider error"): 503,
	} {
		if got := Status(fmt.Errorf("wrapped: %w", cause)); got != status {
			t.Errorf("%v: %d", cause, got)
		}
	}
}
