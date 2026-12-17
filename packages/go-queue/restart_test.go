package queue

import (
	"path/filepath"
	"testing"
)

func TestRestart(t *testing.T) {
	ctx := t.Context()
	now := int64(10)
	path := filepath.Join(t.TempDir(), "jobs")
	q := reopen(t, path, &now)
	expect(t, q.Enqueue(ctx, job("first")), nil)
	expect(t, q.Enqueue(ctx, job("second")), nil)
	first := claim(t, q)
	expect(t, q.Close(), nil)
	q = reopen(t, path, &now)
	state(t, q, "first", Leased)
	state(t, q, "second", Pending)
	idle(t, q)
	expect(t, q.Ack(ctx, first.Token), nil)
	next := claim(t, q)
	expect(t, q.Ack(ctx, next.Token), nil)
	expect(t, q.Close(), nil)
	q = reopen(t, path, &now)
	expect(t, q.Enqueue(ctx, job("first")), nil)
	state(t, q, "first", Done)
	state(t, q, "second", Done)
	idle(t, q)
}
