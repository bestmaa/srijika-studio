package postgres

import (
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5"
)

func decode(rows pgx.Rows) (result []storage.Row, err error) {
	defer func() {
		rows.Close()
		if failure := rows.Err(); failure != nil {
			result, err = nil, classify(failure)
		}
	}()
	fields := rows.FieldDescriptions()
	if !validColumns(fields) {
		return nil, storage.ErrDatabase
	}
	result = make([]storage.Row, 0)
	for rows.Next() {
		row, failure := decodeRow(rows.TypeMap(), fields, rows.RawValues())
		if failure != nil {
			return nil, failure
		}
		result = append(result, row)
	}
	return result, nil
}
