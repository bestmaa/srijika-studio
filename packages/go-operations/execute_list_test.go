package operations

import (
	"reflect"
	"testing"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestListProjection(t *testing.T) {
	call, scope, tx := sampleCall("list"), tenantScope(), withRow()
	tx.rows = append(tx.rows, storage.Row{"note": "next"})
	scope.Filter["note"] = nil
	scope.Readable = []string{"note", "amount", "paid", "tenant"}
	call.Query.Set("filter.amount", "-3")
	call.Query.Set("filter.paid", "false")
	call.Query.Set("sort", "-amount")
	call.Query.Set("limit", "1")
	got, err := execute(t.Context(), tx, call, scope, nil)
	want := storage.Row{"data": []storage.Row{{"note": nil}}, "page": storage.Row{"limit": int64(1), "offset": int64(0), "hasMore": true}}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("unexpected page %v: %v", got, err)
	}
	sql := `SELECT * FROM "srijika_data"."orders" WHERE "note" IS NULL AND "tenant" = $1 AND "amount" = $2 AND "paid" = $3 ORDER BY "amount" DESC, "id" ASC LIMIT $4 OFFSET $5`
	if tx.sql[0] != sql || !reflect.DeepEqual(tx.args[0], []any{"A", int32(-3), false, int64(2), int64(0)}) {
		t.Fatalf("wrong list bindings: %v %v", tx.sql, tx.args)
	}
}
