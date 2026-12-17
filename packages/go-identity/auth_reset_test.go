package identity

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestResetRevocation(t *testing.T) {
	target := storage.Row{"id": "one", "username": "alice", "owner": false, "active": false, "verifier": random(32)}
	tx := &authTrace{results: [][]storage.Row{{target}}}
	body := storage.Row{"username": "alice", "password": random(16)}
	out, err := manage(tx, body, &User{ID: "other", Owner: true}, "reset")
	if err != nil || out.Status != 200 || out.Cookie != "" || len(tx.writes) != 3 {
		t.Fatal("password reset failed")
	}
	encoded, _ := json.Marshal(out.Body)
	var reply map[string]storage.Row
	want := storage.Row{"id": "one", "username": "alice", "owner": false, "active": false}
	if json.Unmarshal(encoded, &reply) != nil || !reflect.DeepEqual(reply["data"], want) {
		t.Fatal("password reset returned private or changed account data")
	}
	change, remove, event := tx.writes[0], tx.writes[1], tx.writes[2]
	if change.args[1] == target["verifier"] || !strings.Contains(remove.sql, "sessions WHERE account=$1") ||
		remove.args[0] != storage.UUID("one") || event.args[1] != "auth.reset" {
		t.Fatal("missing verifier change, revocation or audit")
	}
}
