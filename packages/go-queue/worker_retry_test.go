package queue

import (
	"context"
	"testing"
	"time"
)

func TestWorkerRetries(t *testing.T) {
	q := jobs(t, "one")
	ctx, stop := context.WithTimeout(t.Context(), 2*time.Second)
	defer stop()
	calls := 0
	handler := func(context.Context, string, string) error {
		calls++
		if calls == 1 {
			panic("stopped")
		}
		if calls == 2 {
			return ErrUnavailable
		}
		stop()
		return nil
	}
	expect(t, Run(ctx, q, 1, 1, handler), nil)
	state(t, q, "one", Done)
	if calls != 3 {
		t.Fatal(calls)
	}
}
