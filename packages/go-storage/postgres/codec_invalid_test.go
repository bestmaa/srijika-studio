package postgres

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestMalformedCells(t *testing.T) {
	for oid, raw := range map[uint32][]byte{
		pgtype.Int4OID: {0}, pgtype.UUIDOID: {0},
		pgtype.TextOID: {255}, pgtype.JSONBOID: {0},
		pgtype.NumericOID: nil, pgtype.JSONOID: []byte("{"),
		pgtype.NumericArrayOID: nil, pgtype.TextArrayOID: {0}, pgtype.JSONBArrayOID: {0},
		pgtype.TimestamptzOID: {127, 255, 255, 255, 255, 255, 255, 255},
	} {
		field := binaryField(oid)
		rows := &sampleRows{fields: []pgconn.FieldDescription{field}, raw: [][]byte{raw}}
		if got, err := decode(rows); err != storage.ErrDatabase || got != nil || !rows.closed {
			t.Fatalf("accepted malformed or unsupported OID %d", oid)
		}
	}
}
