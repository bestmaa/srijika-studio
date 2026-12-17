package main

import (
	"bufio"
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func pause(tx storage.Transaction) error {
	_, err := tx.Exec("UPDATE srijika_data.orders SET amount=777")
	require(err == nil)
	_, err = tx.Query("SELECT 1 AS n FROM pg_sleep(25)")
	return err
}

func abort(db storage.Database, input *bufio.Scanner) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- db.Transaction(ctx, pause) }()
	// The observer confirms pg_sleep is active before asking to cancel.
	require(input.Scan() && input.Text() == "cancel")
	cancel()
	require(<-done == storage.ErrCancelled)
}
