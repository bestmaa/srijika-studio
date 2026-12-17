package postgres

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestClassification(t *testing.T) {
	if classify(nil) != nil {
		t.Fatal("success returned an error")
	}
	for input, want := range map[error]storage.Fault{
		storage.ErrDenied: storage.ErrDenied, context.Canceled: storage.ErrCancelled,
		context.DeadlineExceeded: storage.ErrTimeout, pgconn.ErrConnClosed: storage.ErrUnavailable,
		errors.New("hidden"): storage.ErrDatabase,
	} {
		if got := classify(fmt.Errorf("hidden: %w", input)); got != want {
			t.Errorf("expected only %v", want)
		}
	}
}
