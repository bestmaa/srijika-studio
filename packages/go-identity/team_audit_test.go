package identity

import (
	"reflect"
	"strings"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestAuditListUsesBoundFilters(t *testing.T) {
	actor := &User{Owner: true}
	filters := storage.Row{"event": "roles.assign", "correlation": "trace-1"}
	tx := &authTrace{results: [][]storage.Row{{}}}
	if _, err := auditList(tx, filters, actor); err != nil || len(tx.reads) != 1 {
		t.Fatal("audit read failed")
	}
	q := tx.reads[0]
	if !reflect.DeepEqual(q.args, []any{nil, "roles.assign", nil, "trace-1"}) || !strings.HasSuffix(q.sql, "ORDER BY created DESC,id LIMIT 1000") {
		t.Fatal("expected a bounded query with optional filters")
	}
	filters["subject"] = ""
	if _, err := auditList(tx, filters, actor); err != problem(400, "Invalid subject") {
		t.Fatal("invalid filter must not return all records")
	}
}
