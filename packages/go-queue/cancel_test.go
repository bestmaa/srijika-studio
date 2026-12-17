package queue

import (
	"context"
	"testing"
)

func TestCancelledCommands(t *testing.T) {
	now := int64(20)
	q := local(t, &now)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	expect(t, q.Enqueue(ctx, job("one")), context.Canceled)
	_, err := q.Status(t.Context(), "one")
	expect(t, err, ErrMissing)
	expect(t, q.Enqueue(t.Context(), job("one")), nil)
	_, err = q.Claim(ctx)
	expect(t, err, context.Canceled)
	a := claim(t, q)
	expect(t, q.Ack(ctx, a.Token), context.Canceled)
	expect(t, q.Retry(ctx, a.Token, 0), context.Canceled)
	state(t, q, "one", Leased)
	expect(t, q.Close(), nil)
	expect(t, q.Enqueue(t.Context(), job("two")), ErrClosed)
}
