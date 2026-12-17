package queue

import (
	"context"
	"slices"
)

func (s *Store[T]) finish(ctx context.Context, token string, apply func(*entry, int64)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	now, err := s.clock(ctx)
	if err != nil {
		return err
	}
	for i, e := range s.rows {
		if e.State == Leased && e.Token == token {
			rows := slices.Clone(s.rows)
			apply(&rows[i], now)
			return s.commit(ctx, rows)
		}
	}
	return ErrStale
}
