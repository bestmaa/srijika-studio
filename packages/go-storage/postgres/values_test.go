package postgres

import (
	"reflect"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

func checkCodec(t *testing.T, oid uint32, input, want any) {
	t.Helper()
	args, err := params([]any{input})
	if err != nil {
		t.Fatal(err)
	}
	m := pgtype.NewMap()
	for _, format := range []int16{pgtype.BinaryFormatCode, pgtype.TextFormatCode} {
		raw, err := m.Encode(oid, format, args[0], []byte{})
		if err != nil {
			t.Fatalf("cannot bind OID %d", oid)
		}
		column := binaryField(oid)
		column.Format = format
		rows := &sampleRows{fields: []pgconn.FieldDescription{column}, raw: [][]byte{raw}}
		output, err := decode(rows)
		if err != nil || !rows.closed || len(output) != 1 || len(output[0]) != 1 || !reflect.DeepEqual(output[0]["value"], want) {
			t.Fatalf("OID %d format %d returned unexpected data or error %v", oid, format, err)
		}
	}
}
