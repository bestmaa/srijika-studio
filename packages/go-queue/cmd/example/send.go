package main

import (
	"context"
	"errors"
	"sync"
)

type inbox struct {
	mu   sync.Mutex
	sent map[string]notice
}

// A real recipient needs a persistent idempotency key or a unique inbox row.
func (box *inbox) send(ctx context.Context, id string, payload notice) error {
	box.mu.Lock()
	defer box.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	if old, found := box.sent[id]; found {
		if old != payload {
			return errors.New("notification conflict")
		}
		return nil
	}
	box.sent[id] = payload
	return nil
}
