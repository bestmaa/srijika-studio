package sqlite

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
)

func opened(t *testing.T, root string) storage.Database {
	t.Helper()
	db, err := Open(t.Context(), root, postgres.Settings{})
	check(t, err)
	t.Cleanup(db.Close)
	return db
}

func one(t *testing.T, tx storage.Transaction, stmt string, args ...any) storage.Row {
	t.Helper()
	rows, err := tx.Query(stmt, args...)
	check(t, err)
	if len(rows) != 1 {
		t.Fatalf("expected one row, received %v", rows)
	}
	return rows[0]
}
