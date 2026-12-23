package main

import (
	"encoding/json"
	"math"
	"reflect"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func checkExternal(tx storage.Transaction) {
	const sql = `SELECT seq, tags, $3::bigint[] AS ids, $4::jsonb[] AS docs, $5::bytea[] AS chunks
 FROM public.legacy_lines WHERE tenant = $1 AND seq = $2`
	seq := int64(math.MaxInt64)
	dims := []storage.Dimension{{Length: 2, LowerBound: -3}}
	ids := storage.Array{Elements: []any{seq, nil}, Dimensions: dims}
	docs := storage.Array{Elements: []any{json.RawMessage("null"), nil}, Dimensions: dims}
	chunks := storage.Array{Elements: []any{[]byte{0, 255}, nil}, Dimensions: dims}
	rows, err := tx.Query(sql, "chosen", seq, ids, docs, chunks)
	require(err == nil && len(rows) == 1)
	require(reflect.DeepEqual(rows[0]["tags"].(storage.Array).Elements, []any{"a,b", nil, "NULL"}))
	ids.Elements[0] = "9223372036854775807"
	require(reflect.DeepEqual(rows[0]["ids"], ids))
	require(reflect.DeepEqual(rows[0]["docs"], docs))
	require(reflect.DeepEqual(rows[0]["chunks"], chunks))
}
