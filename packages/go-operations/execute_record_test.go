package operations

import (
	"context"
	"testing"
)

func TestRecordLock(t *testing.T) {
	tx, scope := withRow(), tenantScope()
	if _, err := execute(t.Context(), tx, sampleCall("read"), scope, nil); err != nil {
		t.Fatal(err)
	}
	base := `"srijika_data"."orders" WHERE "tenant" = $1 AND "id" = $2`
	if tx.sql[0] != "SELECT * FROM "+base {
		t.Fatal("read acquired a lock or lost scope")
	}
	got, err := execute(t.Context(), tx, sampleCall("delete"), scope, nil)
	if err != nil || got != nil || tx.sql[1] != tx.sql[0]+" FOR UPDATE" || tx.sql[2] != "DELETE FROM "+base {
		t.Fatal("delete must lock and delete only the scoped record")
	}
	tx.rows = nil
	if _, err := execute(t.Context(), tx, sampleCall("update"), scope, nil); err != problem(404, "Record not found.") {
		t.Fatal("missing row did not stop update")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := execute(ctx, tx, sampleCall("delete"), scope, nil); err != context.Canceled || len(tx.sql) != 4 {
		t.Fatal("pre-cancelled request reached the database")
	}
}
