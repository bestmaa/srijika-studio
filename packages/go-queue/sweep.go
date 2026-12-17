package queue

import (
	"context"
	"slices"
)

// Persist observed expiries so a stale token cannot revive after a clock change.
func (s *Store[T]) sweep(ctx context.Context, now int64) error {
	var next []entry
	for i, e := range s.rows {
		state := e.State
		e.refresh(now)
		if state == e.State {
			continue
		}
		if next == nil {
			next = slices.Clone(s.rows)
		}
		next[i] = e
	}
	if next == nil {
		return nil
	}
	return s.commit(ctx, next)
}
