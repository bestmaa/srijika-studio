package queue

import "context"

func (s *Store[T]) commit(ctx context.Context, rows []entry) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if s.disk != nil {
		if err := s.disk.save(ctx, rows); err != nil {
			return err
		}
	}
	s.rows = rows
	return nil
}
