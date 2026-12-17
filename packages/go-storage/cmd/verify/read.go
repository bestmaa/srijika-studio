package main

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func read(db storage.Database, sql string) ([]storage.Row, error) {
	var rows []storage.Row
	err := db.Transaction(context.Background(), func(tx storage.Transaction) error {
		var err error
		rows, err = tx.Query(sql)
		return err
	})
	return rows, err
}

func stale(db storage.Database) {
	var previous storage.Transaction
	err := db.Transaction(context.Background(), func(tx storage.Transaction) error {
		previous = tx
		return nil
	})
	require(err == nil)
	_, err = previous.Query("SELECT 1")
	require(err == storage.ErrClosed)
	_, err = previous.Exec("UPDATE srijika_data.orders SET paid=true")
	require(err == storage.ErrClosed)
}
