package main

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func reject(tx storage.Transaction, command string) error {
	if command == "duplicate" {
		_, err := tx.Query("SELECT 1 AS x, 2 AS x")
		require(err == storage.ErrDatabase)
		return err
	}
	if command == "multiple" {
		_, err := tx.Exec("UPDATE srijika_data.orders SET paid=true; COMMIT")
		require(err != nil)
		return err
	}
	test, ok := statements[command]
	require(ok)
	_, err := tx.Exec(test.sql, test.args...)
	require(err == test.want)
	return err
}
