package postgres

import (
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

func decodeArray(types *pgtype.Map, field pgconn.FieldDescription, element uint32, raw []byte) (any, error) {
	if element == pgtype.JSONBOID {
		var items pgtype.Array[[]byte]
		if types.Scan(field.DataTypeOID, field.Format, raw, &items) != nil {
			return nil, storage.ErrDatabase
		}
		// The JSONB codec has already removed the binary version prefix.
		field.Format = pgtype.TextFormatCode
		return arrayValues(types, field, element, items)
	}
	var items pgtype.Array[pgtype.UndecodedBytes]
	if types.Scan(field.DataTypeOID, field.Format, raw, &items) != nil {
		return nil, storage.ErrDatabase
	}
	return arrayValues(types, field, element, items)
}
