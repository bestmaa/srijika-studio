package queue

import (
	"context"
	"slices"
)

func (s *Store[T]) append(ctx context.Context, e entry) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	now, err := s.clock(ctx)
	if err != nil {
		return err
	}
	total := len(e.Payload)
	for _, old := range s.rows {
		total += len(old.Payload)
		if old.ID == e.ID {
			return sameJob(old, e)
		}
	}
	if e.DeadlineMS <= now {
		e.State = Expired
	}
	if len(s.rows) >= maxEntries || total > maxTotalPayload {
		return ErrUnavailable
	}
	e.ReadyMS = now
	return s.commit(ctx, append(slices.Clip(s.rows), e))
}
