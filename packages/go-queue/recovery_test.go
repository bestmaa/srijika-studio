package queue

import "testing"

func TestLeaseAndRetryExpiry(t *testing.T) {
	ctx := t.Context()
	now := int64(10)
	q := local(t, &now)
	one := job("interrupt")
	one.MaxAttempts = 1
	expect(t, q.Enqueue(ctx, one), nil)
	now = claim(t, q).UntilMS
	idle(t, q)
	state(t, q, one.ID, Exhausted)
	expect(t, q.Enqueue(ctx, job("delay")), nil)
	expect(t, q.Retry(ctx, claim(t, q).Token, 980), nil)
	state(t, q, "delay", Expired)
}
