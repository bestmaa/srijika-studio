package postgres

import (
	"encoding/json"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestInvalidInputs(t *testing.T) {
	for _, value := range []any{
		int(1), 0.0, "text\x00", "\xff", json.RawMessage(""), json.RawMessage("true false"),
		storage.UUID("0123456789abcdef0123456789abcdef"),
		storage.UUID("01234567_89ab-cdef-0123-456789abcdef"),
		storage.Timestamp("2024-01-01 00:00:00Z"),
		storage.Timestamp("2024-02-30T00:00:00Z"),
		storage.Timestamp("2024-01-01T00:00:60Z"),
		storage.Timestamp("2024-01-01T00:00:00+24:00"),
		storage.Timestamp("9999-12-31T23:59:59-00:01"),
	} {
		if got, err := params([]any{true, value}); got != nil || err != storage.ErrInvalid {
			t.Errorf("accepted invalid %T", value)
		}
	}
}
