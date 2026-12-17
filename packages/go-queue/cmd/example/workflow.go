package main

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-queue"
)

func submit(ctx context.Context, q queue.Queue[notice]) error {
	var db orders
	if db.ready(false) != rollback || db.relay(ctx, q) != nil {
		return queue.ErrUnavailable
	}
	if _, err := q.Claim(ctx); err != queue.ErrEmpty {
		return queue.ErrUnavailable
	}
	if err := db.ready(true); err != nil {
		return err
	}
	pending := db.pending
	if err := db.relay(ctx, q); err != nil {
		return err
	}
	// Simulate an interruption after enqueue and before the sent marker commits.
	db.pending = pending
	return db.relay(ctx, q)
}
