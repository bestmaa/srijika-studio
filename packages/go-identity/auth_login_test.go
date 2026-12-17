package identity

import (
	"testing"

	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestFailedLogin(t *testing.T) {
	local := &Local{}
	tx := &authTrace{results: [][]storage.Row{nil, nil, nil, make([]storage.Row, 8)}}
	req := operations.Request{Method: "POST"}
	body := storage.Row{"username": "nobody", "password": random(16)}
	out, err := local.auth(tx, req, "sign-in", nil, body)
	if err != nil || out.Status != 401 || out.Cookie != "" || len(tx.writes) != 1 {
		t.Fatal("login denial must commit a single event")
	}
	args := tx.writes[0].args
	if args[0] != "anonymous" || args[1] != "auth.denied" || args[2] != "unknown" {
		t.Fatal("unexpected denial metadata")
	}
	_, err = local.auth(tx, req, "sign-in", nil, body)
	if err != problem(429, "Try again in five minutes.") || len(tx.writes) != 1 {
		t.Fatal("throttled login must stop before writing a new event")
	}
}
