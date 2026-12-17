package identity

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestRoleMatrixLooksUpOthersOnlyForOwners(t *testing.T) {
	tx := &authTrace{results: [][]storage.Row{{}, {{"id": "member"}}, {}, {}}}
	staff := &User{ID: "staff"}
	query := storage.Row{"username": "different"}
	if _, err := roleMatrix(nil, query, staff); err != problem(403, "Owner required.") {
		t.Fatal("staff may only see their own assignments")
	}
	if _, err := roleMatrix(tx, nil, staff); err != nil || tx.reads[0].args[0] != storage.UUID("staff") {
		t.Fatal("missing user must select the current account")
	}
	actor := &User{Owner: true}
	if _, err := roleMatrix(tx, query, actor); err != nil || tx.reads[1].args[0] != "different" || tx.reads[2].args[0] != storage.UUID("member") {
		t.Fatal("owner must see only the requested account")
	}
	if _, err := roleMatrix(tx, query, actor); err != problem(404, "Invalid request.") {
		t.Fatal("unknown username must not default to current account")
	}
}
