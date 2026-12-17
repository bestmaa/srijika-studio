package main

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func rollback(db storage.Database, command string) {
	var expected error
	err := db.Transaction(context.Background(), func(tx storage.Transaction) error {
		n, err := tx.Exec("UPDATE srijika_data.orders SET amount=999")
		require(err == nil && n == 1)
		if command == "rollback" {
			expected = storage.ErrCancelled
			return expected
		}
		expected = reject(tx, command)
		// Ignoring a failed statement must not allow the preceding write to commit.
		return nil
	})
	require(expected != nil && err == expected)
}
