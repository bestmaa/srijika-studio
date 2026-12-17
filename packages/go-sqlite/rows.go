package sqlite

import (
	"database/sql"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (s statement) read(rows *sql.Rows, fields schema) ([]storage.Row, error) {
	names, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	values := make([]any, len(names))
	pointers := make([]any, len(names))
	for i := range values {
		pointers[i] = &values[i]
	}
	result := make([]storage.Row, 0)
	for rows.Next() {
		if err := rows.Scan(pointers...); err != nil {
			return nil, err
		}
		row, err := s.decode(names, values, fields)
		if err != nil {
			return nil, err
		}
		result = append(result, row)
	}
	return result, rows.Err()
}
