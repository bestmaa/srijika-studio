package sqlite

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestTimestampPrecision(t *testing.T) {
	bound, err := parameter(storage.Timestamp("2026-01-01T01:00:00.12345+01:00"))
	if err != nil || bound != "2026-01-01T00:00:00.123450Z" {
		t.Fatal("SQLite values must retain microseconds for comparisons", err)
	}
	reply, err := scalar("timestamp", bound)
	if err != nil || reply != "2026-01-01T00:00:00.123Z" {
		t.Fatal("Expected the same wire precision as PostgreSQL", err)
	}
	if _, err := parameter(storage.Timestamp("2026-01-01T00:00:00.1234567Z")); err == nil {
		t.Fatal("Unsupported fractional precision")
	}
}
