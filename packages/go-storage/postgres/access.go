package postgres

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func (s *scope) statement(sql string, args []any, read bool) ([]storage.Row, int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.tx == nil {
		return nil, 0, storage.ErrClosed
	}
	if s.fault != nil {
		return nil, 0, s.fault
	}
	s.fault = storage.ErrInvalid
	if !statement(sql) {
		return nil, 0, s.fault
	}
	values, err := params(args)
	if err != nil {
		return nil, 0, err
	}
	s.fault = storage.ErrDatabase
	data, count, err := s.execute(sql, values, read)
	s.fault = outcome(s.ctx, err)
	if s.fault != nil {
		return nil, 0, s.fault
	}
	return data, count, nil
}
