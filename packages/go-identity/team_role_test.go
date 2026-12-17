package identity

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestPermissionWriteFailurePreventsActivity(t *testing.T) {
	local := &Local{routes: []string{"GET /api/tickets/:id"}}
	tx := &authTrace{results: [][]storage.Row{{{"id": "role"}}}, fault: storage.ErrDatabase}
	input := storage.Row{"name": "Service", "permissions": []any{"GET /api/tickets/:id"}}
	actor := &User{Owner: true}
	if _, err := local.saveRole(tx, input, actor); err != storage.ErrDatabase || len(tx.writes) != 1 {
		t.Fatal("a failed permission write must abort the role change")
	}
}

func TestDepartmentConflictPreventsActivity(t *testing.T) {
	tx := &authTrace{results: [][]storage.Row{{}}}
	_, err := addDepartment(tx, storage.Row{"name": "global"}, &User{Owner: true})
	if err != problem(409, "Invalid request.") || len(tx.writes) != 0 {
		t.Fatal("an existing department must not be recreated")
	}
}
