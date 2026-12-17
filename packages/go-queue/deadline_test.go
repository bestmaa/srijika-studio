package queue

import "testing"

func TestAbsoluteDeadline(t *testing.T) {
	ctx := t.Context()
	now := int64(999)
	q := local(t, &now)
	expect(t, q.Enqueue(ctx, job("a")), nil)
	a := claim(t, q)
	if a.UntilMS != 1000 {
		t.Fatal(a.UntilMS)
	}
	now++
	expect(t, q.Ack(ctx, a.Token), ErrStale)
	expect(t, q.Enqueue(ctx, job("b")), nil)
	state(t, q, "a", Expired)
	state(t, q, "b", Expired)
	later := job("b")
	later.DeadlineMS += 500
	expect(t, q.Enqueue(ctx, later), nil)
	later.Payload = "changed"
	expect(t, q.Enqueue(ctx, later), ErrConflict)
	now--
	idle(t, q)
}
