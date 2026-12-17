package queue

import (
	"context"
	"testing"
	"time"
)

func TestWorkerDeadline(t *testing.T) {
	q := jobs(t)
	deadline := time.Now().Add(200 * time.Millisecond).UnixMilli()
	expect(t, q.Enqueue(t.Context(), Job[string]{"a", "ready", deadline, 1}), nil)
	ctx, stop := context.WithTimeout(t.Context(), 2*time.Second)
	defer stop()
	observed := int64(0)
	handler := func(ctx context.Context, _ string, _ string) error {
		until, _ := ctx.Deadline()
		observed = until.UnixMilli()
		<-ctx.Done()
		stop()
		return nil
	}
	expect(t, Run(ctx, q, 1, 0, handler), nil)
	if observed != deadline {
		t.Fatal(observed)
	}
	state(t, q, "a", Expired)
}
