package sqlite

import (
	"encoding/json"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestBadInput(t *testing.T) {
	for _, v := range []any{"a\x00b", json.RawMessage("{"), storage.UUID("x"), storage.Timestamp("2026-02-30"), 3.2} {
		if _, err := convert("SELECT $1", []any{v}); err != storage.ErrInvalid {
			t.Fatal(v, err)
		}
	}
	for _, text := range []string{"SELECT $2", "SELECT $0", "SELECT ?1", "SELECT $1; DELETE FROM items", "PRAGMA foreign_keys=0", "SELECT 'unterminated"} {
		if _, err := convert(text, []any{int32(1)}); err != storage.ErrInvalid {
			t.Fatal(text, err)
		}
	}
}
