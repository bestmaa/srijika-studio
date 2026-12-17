package queue

import "context"

// Status retains terminal states to prevent duplicate enqueue after completion.
func (s *Store[T]) Status(ctx context.Context, id string) (State, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.clock(ctx)
	if err != nil {
		return "", err
	}
	for _, e := range s.rows {
		if e.ID == id {
			return e.State, nil
		}
	}
	return "", ErrMissing
}
