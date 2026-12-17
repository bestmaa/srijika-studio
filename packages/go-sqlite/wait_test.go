package sqlite

import (
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
	"testing"
	"time"
)

func TestOneWriter(t *testing.T) {
	db, err := Open(t.Context(), project(t), postgres.Settings{Wait: 20 * time.Millisecond})
	check(t, err)
	defer db.Close()
	check(t, db.Transaction(t.Context(), func(tx storage.Transaction) error {
		pending := make(chan error, 1)
		go func() {
			pending <- db.Transaction(t.Context(), func(tx storage.Transaction) error { return nil })
		}()
		if err := <-pending; err != storage.ErrBusy {
			t.Fatal(err)
		}
		return nil
	}))
}
