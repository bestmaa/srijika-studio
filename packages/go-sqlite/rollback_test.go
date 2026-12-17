package sqlite

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestRollback(t *testing.T) {
	db := opened(t, project(t))
	var stale storage.Transaction
	for stmt, want := range failures() {
		err := db.Transaction(t.Context(), func(tx storage.Transaction) error {
			stale = tx
			one(t, tx, insert, "private", true, int32(3), nil)
			tx.Exec(stmt)
			return nil
		})
		if err != want {
			t.Fatal(stmt, err)
		}
		if _, err := stale.Query("SELECT 1"); err != storage.ErrClosed {
			t.Fatal(err)
		}
	}
}
