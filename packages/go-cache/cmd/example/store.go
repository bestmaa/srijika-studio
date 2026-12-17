package main

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-cache"
)

func (s *orders) load(_ context.Context, rec cache.Record, _ cache.Scope) (cache.Row, error) {
	s.loads++
	return cache.Row{
		"id": rec.ID, "status": s.status,
		"total": int32(12), "internal_note": "private",
	}, nil
}

func (s *orders) change(ctx context.Context, next string, commit bool) error {
	if !commit {
		return rolledBack
	}
	s.status = next
	// The change has committed. A cleanup failure must not retry the write.
	s.cleanup = s.reader.Invalidate(ctx, s.record)
	return nil
}
