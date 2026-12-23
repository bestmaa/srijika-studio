package postgres

import (
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

func validColumns(fields []pgconn.FieldDescription) bool {
	seen := make(map[string]bool, len(fields))
	for _, field := range fields {
		if seen[field.Name] || !validText(field.Name) {
			return false
		}
		seen[field.Name] = true
		switch field.DataTypeOID {
		case pgtype.BoolOID, pgtype.ByteaOID, pgtype.Int2OID, pgtype.Int4OID, pgtype.Int8OID,
			pgtype.OIDOID, pgtype.TextOID, pgtype.VarcharOID, pgtype.BPCharOID, pgtype.NameOID,
			pgtype.UUIDOID, pgtype.TimestamptzOID, pgtype.JSONOID, pgtype.JSONBOID:
		default:
			if arrayTypes[field.DataTypeOID] == 0 {
				return false
			}
		}
	}
	return true
}
