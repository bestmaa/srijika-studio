package operations

import (
	"context"
	"reflect"
	"testing"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestScopedLockedAction(t *testing.T) {
	call, tx := sampleCall("cancel"), withRow()
	call.Input = []byte(`{"grams":1e2}`)
	action := func(_ context.Context, db storage.Transaction, c Call, row storage.Row) (storage.Row, error) {
		sql := `SELECT * FROM "srijika_data"."orders" WHERE "tenant" = $1 AND "id" = $2 FOR UPDATE`
		if db != tx || len(tx.sql) != 1 || tx.sql[0] != sql || row["tenant"] != "A" || string(c.Input) != `{"grams":100}` {
			t.Fatal("action skipped lock, validation or transaction")
		}
		c.Fields["tenant"] = Field{}
		return row, nil
	}
	got, err := execute(t.Context(), tx, call, tenantScope(), action)
	want := storage.Row{"data": storage.Row{"id": sampleID, "note": nil}}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatal("projection changed despite private fields")
	}
}
