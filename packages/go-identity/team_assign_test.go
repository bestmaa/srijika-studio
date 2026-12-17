package identity

import (
	"encoding/json"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestAssignmentsKeepDepartmentAndRejectPartialMatches(t *testing.T) {
	row := storage.Row{"account": "target", "department": "kitchen"}
	actor := &User{ID: "owner", Owner: true}
	input := storage.Row{"username": "staff", "department": "Kitchen", "roles": []any{"Service", "Service"}}
	tx := &authTrace{results: [][]storage.Row{{row}, {row}}}
	if _, err := assignRoles(tx, input, actor); err != nil || len(tx.writes) != 3 {
		t.Fatal("expected replacement and an audit event")
	}
	for _, write := range tx.writes[:2] {
		if write.args[0] != storage.UUID("target") || write.args[1] != storage.UUID("kitchen") {
			t.Fatal("changed another scope")
		}
	}
	if string(tx.writes[1].args[2].(json.RawMessage)) != `["Service"]` || tx.writes[2].args[1] != "roles.assign" {
		t.Fatal("incorrect assignment")
	}
	input["roles"] = []any{"Service", "Missing"}
	if _, err := assignRoles(tx, input, actor); err != problem(400, "Unknown role.") || len(tx.writes) != 5 {
		t.Fatal("partial role match must trigger rollback without recording success")
	}
}
