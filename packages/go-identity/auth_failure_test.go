package identity

import (
	"testing"

	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestSessionWriteFailure(t *testing.T) {
	tx := &authTrace{fault: storage.ErrDatabase}
	local := &Local{}
	out, err := local.issueSession(tx, operations.Request{}, User{ID: "id"})
	if err != storage.ErrDatabase || out.Cookie != "" || out.Body != nil {
		t.Fatal("failed session write exposed a login")
	}
}
