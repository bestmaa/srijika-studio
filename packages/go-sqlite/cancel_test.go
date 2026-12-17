package sqlite

import (
	"context"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestCancellation(t *testing.T) {
	db := opened(t, project(t))
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	err := db.Transaction(ctx, func(tx storage.Transaction) error {
		one(t, tx, insert, "discarded", true, int32(3), nil)
		cancel()
		return nil
	})
	if err != storage.ErrCancelled {
		t.Fatal(err)
	}
	check(t, db.Transaction(t.Context(), func(tx storage.Transaction) error {
		one(t, tx, insert, "committed", false, nil, nil)
		return nil
	}))
	db.Close()
	if err := db.Transaction(t.Context(), func(tx storage.Transaction) error { return nil }); err != storage.ErrClosed {
		t.Fatal(err)
	}
}
