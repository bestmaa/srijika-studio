package queue

import (
	"path/filepath"
	"testing"
)

func TestScheduledRetryRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "private")
	ctx := t.Context()
	now := int64(100)
	q := reopen(t, path, &now)
	j := job("event")
	expect(t, q.Enqueue(ctx, j), nil)
	expect(t, q.Retry(ctx, claim(t, q).Token, 20), nil)
	expect(t, q.Close(), nil)
	q = reopen(t, path, &now)
	now = 119
	idle(t, q)
	now++
	a := claim(t, q)
	if a.Attempt != 2 || a.Job != j {
		t.Fatal("incorrect retry state")
	}
	expect(t, q.Ack(ctx, a.Token), nil)
	j.Payload = "new"
	expect(t, q.Enqueue(ctx, j), ErrConflict)
	state(t, q, j.ID, Done)
}
