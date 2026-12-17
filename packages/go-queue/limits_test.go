package queue

import (
	"context"
	"testing"
)

func TestWorkerConfiguration(t *testing.T) {
	q := jobs(t, "a")
	ctx := t.Context()
	handler := func(context.Context, string, string) error { return nil }
	expect(t, Run(ctx, q, 0, 0, handler), ErrInvalid)
	expect(t, Run(ctx, q, 1, -1, handler), ErrInvalid)
	expect(t, Run(ctx, q, 1, 0, nil), ErrInvalid)
	for _, c := range []Config{{Concurrency: -1}, {Concurrency: 1025}, {LeaseMS: -1}} {
		_, err := New[string](c)
		expect(t, err, ErrInvalid)
	}
	state(t, q, "a", Pending)
}
