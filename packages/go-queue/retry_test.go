package queue

import "testing"

func TestRetryBudget(t *testing.T) {
	ctx := t.Context()
	now := int64(42)
	q := local(t, &now)
	expect(t, q.Enqueue(ctx, job("one")), nil)
	a := claim(t, q)
	expect(t, q.Retry(ctx, a.Token, -1), ErrInvalid)
	expect(t, q.Retry(ctx, a.Token, 5), nil)
	now += 4
	idle(t, q)
	now++
	b := claim(t, q)
	expect(t, q.Retry(ctx, b.Token, 0), nil)
	c := claim(t, q)
	if a.Attempt != 1 || b.Attempt != 2 || c.Attempt != 3 {
		t.Fatal("wrong attempt count")
	}
	expect(t, q.Retry(ctx, c.Token, 0), nil)
	expect(t, q.Enqueue(ctx, job("one")), nil)
	state(t, q, "one", Exhausted)
	idle(t, q)
}
