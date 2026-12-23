package main

import (
	"encoding/json"
	"math"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

const note = "Café 'नमस्ते' $1"

func create(tx storage.Transaction) error {
	id := storage.UUID("AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA")
	when := storage.Timestamp("2026-01-02T00:15:30.456789+05:30")
	const insert = "INSERT INTO srijika_data.orders(id,note,amount,paid,placed,parent) VALUES ($1,$2,$3,$4,$5,$6)"
	n, err := tx.Exec(insert, id, note, int32(math.MinInt32), false, when, nil)
	require(err == nil && n == 1)
	const query = "SELECT $1::bigint AS n,$2::jsonb AS doc,$3::bytea AS bytes"
	doc := json.RawMessage("[9007199254740993,false,null]")
	rows, err := tx.Query(query, int64(math.MaxInt64), doc, []byte{0, 255})
	require(err == nil && len(rows) == 1)
	require(rows[0]["n"] == "9223372036854775807")
	value, err := json.Marshal(rows[0]["doc"].(json.RawMessage))
	require(err == nil && string(value) == string(doc))
	require(string(rows[0]["bytes"].([]byte)) == "\x00\xff")
	checkExternal(tx)
	return nil
}
