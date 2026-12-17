package queue

import "context"

func (s *Store[T]) clock(ctx context.Context) (int64, error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	if s.closed || s.config.NowMS == nil {
		return 0, ErrClosed
	}
	if s.disk != nil && s.disk.uncertain {
		return 0, ErrUnavailable
	}
	now := s.config.NowMS()
	if now < 0 || now > maxTimeMS {
		return 0, ErrInvalid
	}
	return now, s.sweep(ctx, now)
}
