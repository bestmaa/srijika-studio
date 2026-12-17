package storage_test

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestDriverIndependentStatus(t *testing.T) {
	checks := map[error]int{
		storage.ErrInvalid: 400, storage.ErrCheck: 409, storage.ErrUnique: 409, storage.ErrForeignKey: 409,
		storage.ErrDenied: 403, storage.ErrMissing: 404, storage.ErrClosed: 503, storage.ErrBusy: 503,
		storage.ErrUnavailable: 503, storage.ErrTimeout: 504, storage.ErrCancelled: 504,
		context.Canceled: 504, context.DeadlineExceeded: 504, storage.ErrConfiguration: 500,
		storage.ErrDatabase: 500, storage.ErrDrift: 500, errors.New("private"): 500,
	}
	for err, want := range checks {
		if storage.Status(fmt.Errorf("custom: %w", err)) != want {
			t.Errorf("unexpected status for %v", err)
		}
	}
	if storage.Status(nil) != 200 {
		t.Fatal("expected success")
	}
}
