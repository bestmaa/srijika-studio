package main

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-queue"
)

func TestOutboxRelay(t *testing.T) {
	ctx := t.Context()
	q := memory(t)
	var db orders
	if db.ready(false) != rollback || db.relay(ctx, q) != nil {
		t.Fatal("rollback failed")
	}
	if _, err := q.Claim(ctx); err != queue.ErrEmpty {
		t.Fatal("rollback leaked a job")
	}
	q.Close()
	if db.ready(true) != nil || db.relay(ctx, q) != queue.ErrClosed || db.pending == nil {
		t.Fatal("event not retained")
	}
	q = memory(t)
	defer q.Close()
	if db.relay(ctx, q) != nil || db.pending != nil {
		t.Fatal("recovery failed")
	}
	if err := deliver(ctx, q); err != nil {
		t.Fatal(err)
	}
}
