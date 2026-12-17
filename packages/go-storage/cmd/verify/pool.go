package main

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func reuse(db storage.Database) {
	const pid = "SELECT pg_backend_pid() AS pid"
	var before int32
	err := db.Transaction(context.Background(), func(tx storage.Transaction) error {
		_, nested := read(db, pid)
		require(nested == storage.ErrBusy)
		rows, err := tx.Query(pid + ", set_config('srijika.probe','unsafe',false) AS setting")
		require(err == nil && len(rows) == 1)
		require(rows[0]["setting"] == "unsafe")
		before = rows[0]["pid"].(int32)
		return nil
	})
	require(err == nil)
	rows, err := read(db, pid+", current_setting('srijika.probe',true) AS setting")
	require(err == nil && len(rows) == 1 && rows[0]["pid"] == before)
	require(rows[0]["setting"] != "unsafe")
}
