package queue

import "context"

func (s *Store[T]) Claim(ctx context.Context) (Lease[T], error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now, err := s.clock(ctx)
	if err != nil {
		return Lease[T]{}, err
	}
	i := s.choose(now)
	if i < 0 {
		return Lease[T]{}, ErrEmpty
	}
	return s.lease(ctx, i, now)
}
