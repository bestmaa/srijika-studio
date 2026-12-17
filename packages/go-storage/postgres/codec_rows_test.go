package postgres

import (
	"context"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestDecodeReturnsNoPartialRows(t *testing.T) {
	field := binaryField(pgtype.BoolOID)
	samples := []sampleRows{
		{fields: []pgconn.FieldDescription{field, field}, read: true},
		{fields: []pgconn.FieldDescription{field}, raw: [][]byte{{2}}},
		{fields: []pgconn.FieldDescription{field}, raw: [][]byte{nil}, err: context.Canceled},
	}
	for i := range samples {
		rows := &samples[i]
		output, err := decode(rows)
		want := storage.ErrDatabase
		if rows.err != nil {
			want = storage.ErrCancelled
		}
		if output != nil || err != want || !rows.closed {
			t.Fatalf("case %d returned partial data, wrong error or open rows", i)
		}
	}
}
