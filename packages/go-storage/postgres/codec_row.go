package postgres

import (
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

func decodeRow(types *pgtype.Map, fields []pgconn.FieldDescription, raw [][]byte) (storage.Row, error) {
	if types == nil || len(raw) != len(fields) {
		return nil, storage.ErrDatabase
	}
	row := make(storage.Row, len(fields))
	for i, field := range fields {
		value, err := decodeCell(types, field, raw[i])
		if err != nil {
			return nil, err
		}
		row[field.Name] = value
	}
	return row, nil
}
