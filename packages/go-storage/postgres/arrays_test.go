package postgres

import (
	"encoding/json"
	"math"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestArrayCodecs(t *testing.T) {
	check := func(oid uint32, in, out any) {
		t.Helper()
		value := storage.Array{Elements: []any{in, nil}, Dimensions: []storage.Dimension{{Length: 2, LowerBound: -1}}}
		want := storage.Array{Elements: []any{out, nil}, Dimensions: value.Dimensions}
		checkCodec(t, oid, value, want)
	}
	check(pgtype.Int8ArrayOID, int64(math.MaxInt64), "9223372036854775807")
	check(pgtype.JSONBArrayOID, json.RawMessage("null"), json.RawMessage("null"))
	check(pgtype.JSONBArrayOID, json.RawMessage("[9007199254740993]"), json.RawMessage("[9007199254740993]"))
	check(pgtype.TextArrayOID, "NULL", "NULL")
	check(pgtype.BoolArrayOID, false, false)
	check(pgtype.ByteaArrayOID, []byte{0, 255}, []byte{0, 255})
	check(pgtype.ByteaArrayOID, []byte{}, []byte{})
	check(pgtype.Int4ArrayOID, int32(-8), int32(-8))
	check(pgtype.UUIDArrayOID, storage.UUID("abcdef01-2345-6789-abcd-ef0123456789"), "abcdef01-2345-6789-abcd-ef0123456789")
	check(pgtype.TimestamptzArrayOID, storage.Timestamp("1970-01-01T05:29:59.999999+05:30"), "1969-12-31T23:59:59.999999Z")
}
