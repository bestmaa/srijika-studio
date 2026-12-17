package postgres

import (
	"encoding/json"
	"math"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestRoundTrip(t *testing.T) {
	checkCodec(t, pgtype.BoolOID, false, false)
	checkCodec(t, pgtype.TextOID, "é", "é")
	checkCodec(t, pgtype.ByteaOID, []byte{0, 255}, []byte{0, 255})
	checkCodec(t, pgtype.ByteaOID, []byte(nil), []byte{})
	checkCodec(t, pgtype.Int4OID, int32(math.MinInt32), int32(math.MinInt32))
	checkCodec(t, pgtype.Int8OID, int64(math.MaxInt64), "9223372036854775807")
	checkCodec(t, pgtype.UUIDOID, storage.UUID("ABCDEF01-2345-6789-abcd-ef0123456789"), "abcdef01-2345-6789-abcd-ef0123456789")
	checkCodec(t, pgtype.TimestamptzOID, storage.Timestamp("1970-01-01T05:29:59.999999+05:30"), "1969-12-31T23:59:59.999Z")
	for _, oid := range []uint32{pgtype.JSONOID, pgtype.JSONBOID} {
		checkCodec(t, oid, nil, nil)
		for _, body := range []json.RawMessage{[]byte("null"), []byte("[9223372036854775807]")} {
			checkCodec(t, oid, body, body)
		}
	}
}
