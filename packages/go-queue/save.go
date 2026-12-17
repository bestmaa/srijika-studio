package queue

import "context"

func (s *snapshot) save(ctx context.Context, rows []entry) error {
	if !s.valid() {
		return ErrUnavailable
	}
	data, err := encode(rows)
	if err != nil {
		return err
	}
	if err = s.stage(data); err != nil {
		return err
	}
	defer s.discard()
	if err = ctx.Err(); err != nil {
		return err
	}
	if !s.valid() || s.root.Rename(pendingFile, stateFile) != nil {
		return ErrUnavailable
	}
	// Publication succeeded. A failed directory sync requires reopening to reconcile.
	if s.lock.Sync() != nil {
		s.uncertain = true
		return ErrUnavailable
	}
	return nil
}
