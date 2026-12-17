package postgres

import "github.com/bestmaa/srijika-studio/packages/go-storage"

// Query uses PostgreSQL's extended protocol even with zero arguments.
// A direct Exec without arguments would accept multiple statements.
func (s *scope) execute(sql string, values []any, read bool) ([]storage.Row, int64, error) {
	rows, err := s.tx.Query(s.ctx, sql, values...)
	if err != nil {
		return nil, 0, err
	}
	if read {
		data, err := decode(rows)
		return data, 0, err
	}
	rows.Close()
	return nil, rows.CommandTag().RowsAffected(), rows.Err()
}
