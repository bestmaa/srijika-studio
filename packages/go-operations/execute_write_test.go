package operations

import (
	"reflect"
	"testing"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestBoundWrites(t *testing.T) {
	call, tx := sampleCall("create"), withRow()
	call.Input = []byte(`{"note":"Café ' $2"}`)
	if _, err := execute(t.Context(), tx, call, tenantScope(), nil); err != nil {
		t.Fatal(err)
	}
	insert := `INSERT INTO "srijika_data"."orders" ("note","tenant") VALUES ($1,$2) RETURNING *`
	if tx.sql[0] != insert || !reflect.DeepEqual(tx.args[0], []any{"Café ' $2", "A"}) {
		t.Fatal("create omitted scope or interpolated data")
	}
	call = sampleCall("update")
	call.Input = []byte(`{"note":null}`)
	if _, err := execute(t.Context(), tx, call, tenantScope(), nil); err != nil {
		t.Fatal(err)
	}
	update := `UPDATE "srijika_data"."orders" SET "note" = $3 WHERE "tenant" = $1 AND "id" = $2 RETURNING *`
	if tx.sql[2] != update || !reflect.DeepEqual(tx.args[2], []any{"A", storage.UUID(sampleID), nil}) {
		t.Fatal("update omitted scope or lost explicit null")
	}
}
