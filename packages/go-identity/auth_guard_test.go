package identity

import (
	"testing"

	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestAuthGuards(t *testing.T) {
	tx := &authTrace{results: [][]storage.Row{{{"id": "existing"}}}}
	req := operations.Request{Method: "POST"}
	local := &Local{}
	for _, v := range []struct {
		action string
		user   *User
		want   error
	}{
		{"me", nil, problem(404, "Unknown route.")},
		{"bootstrap", nil, problem(409, "Owner already configured.")},
		{"sign-out", nil, problem(401, "Sign in first.")},
		{"reset", nil, problem(401, "Sign in first.")},
		{"reset", &User{}, problem(403, "Owner required.")},
	} {
		if _, err := local.auth(tx, req, v.action, v.user, nil); err != v.want || len(tx.writes) != 0 {
			t.Errorf("wrong rejection for %s", v.action)
		}
	}
}
