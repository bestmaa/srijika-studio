package main

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-queue"
)

// Mark sent only after successful enqueue. A retry uses the original event ID.
func (db *orders) relay(ctx context.Context, q queue.Queue[notice]) error {
	e := db.pending
	if e == nil {
		return nil
	}
	job := queue.Job[notice]{ID: e.ID, Payload: e.Payload, DeadlineMS: e.DeadlineMS, MaxAttempts: 3}
	if err := q.Enqueue(ctx, job); err != nil {
		return err
	}
	db.pending = nil
	return nil
}
