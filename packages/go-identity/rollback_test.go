//go:build unix

package identity

import (
	"encoding/json"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"testing"
)

func TestSetupCommitFailure(t *testing.T) {
	db := &failCommit{}
	l := &Local{dir: t.TempDir(), db: db, admin: true}
	proof, err := l.proof(true)
	if err != nil {
		t.Fatal(err)
	}
	body, err := json.Marshal(storage.Row{"username": "owner", "password": random(16), "setup": proof})
	if err != nil {
		t.Fatal(err)
	}
	r := operations.Request{Path: "/api/_modules/auth/bootstrap", Method: "POST", Headers: map[string]string{"content-type": "application/json"}, Body: body}
	out := l.Handle(t.Context(), r)
	if !db.completed || out.Status != 500 || out.Cookie != "" || l.verify(proof) != nil {
		t.Fatal("commit failure lost setup proof")
	}
	if _, exposed := out.Body.(map[string]string)["data"]; exposed {
		t.Fatal("uncommitted account exposed")
	}
}
