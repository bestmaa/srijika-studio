package sqlite

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func (s *scope) execute(stmt statement, query bool) ([]storage.Row, int64, error) {
	if !query {
		result, err := s.tx.ExecContext(s.ctx, stmt.text, stmt.args...)
		if err != nil {
			return nil, 0, err
		}
		n, err := result.RowsAffected()
		return nil, n, err
	}
	rows, err := s.tx.QueryContext(s.ctx, stmt.text, stmt.args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	result, err := stmt.read(rows, s.fields)
	return result, 0, err
}
