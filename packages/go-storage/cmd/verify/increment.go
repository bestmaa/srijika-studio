package main

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func increment(tx storage.Transaction) error {
	rows, err := tx.Query("SELECT id,amount FROM srijika_data.orders FOR UPDATE")
	require(err == nil && len(rows) == 1)
	amount := rows[0]["amount"].(int32)
	id := storage.UUID(rows[0]["id"].(string))
	n, err := tx.Exec("UPDATE srijika_data.orders SET amount=$1 WHERE id=$2", amount+1, id)
	require(err == nil && n == 1)
	return nil
}
