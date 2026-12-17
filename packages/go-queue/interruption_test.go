package queue

import (
	"path/filepath"
	"testing"
)

func TestFenceAfterInterruption(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "jobs")
	now := int64(50)
	q := reopen(t, path, &now)
	expect(t, q.Enqueue(ctx, job("one")), nil)
	first := claim(t, q)
	expect(t, q.Close(), nil)
	q = reopen(t, path, &now)
	now = first.UntilMS
	next := claim(t, q)
	if next.Token == first.Token || next.Attempt != 2 || next.Job != first.Job {
		t.Fatal("lease mismatch")
	}
	expect(t, q.Ack(ctx, first.Token), ErrStale)
	expect(t, q.Retry(ctx, first.Token, 0), ErrStale)
	state(t, q, "one", Leased)
	expect(t, q.Ack(ctx, next.Token), nil)
	expect(t, q.Ack(ctx, next.Token), ErrStale)
	state(t, q, "one", Done)
}
