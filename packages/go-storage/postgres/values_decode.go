package postgres

import (
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

func decodeScalar(types *pgtype.Map, field pgconn.FieldDescription, raw []byte, layout string) (any, error) {
	if raw == nil {
		return nil, nil
	}
	oid, format := field.DataTypeOID, field.Format
	if oid == pgtype.JSONOID || oid == pgtype.JSONBOID {
		return decodeJSON(types, oid, format, raw)
	}
	if oid == pgtype.BoolOID && format == pgtype.BinaryFormatCode && len(raw) == 1 && raw[0] > 1 {
		return nil, storage.ErrDatabase
	}
	kind, ok := types.TypeForOID(oid)
	if !ok {
		return nil, storage.ErrDatabase
	}
	value, err := kind.Codec.DecodeValue(types, oid, format, raw)
	if err != nil {
		return nil, storage.ErrDatabase
	}
	return canonical(value, layout)
}
