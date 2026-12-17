package sqlite

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func (s *scope) Query(text string, args ...any) ([]storage.Row, error) {
	rows, _, err := s.statement(text, args, true)
	return rows, err
}

func (s *scope) Exec(text string, args ...any) (int64, error) {
	_, count, err := s.statement(text, args, false)
	return count, err
}

func (s *scope) statement(text string, args []any, query bool) ([]storage.Row, int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.tx == nil {
		return nil, 0, storage.ErrClosed
	}
	if s.fault != nil {
		return nil, 0, s.fault
	}
	stmt, err := convert(text, args)
	if err != nil {
		s.fault = err
		return nil, 0, err
	}
	rows, n, err := s.execute(stmt, query)
	s.fault = outcome(s.ctx, err)
	return rows, n, s.fault
}
