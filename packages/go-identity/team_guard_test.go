package identity

import (
	"testing"

	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
)

func TestTeamGuardBeforeDatabase(t *testing.T) {
	local := &Local{}
	staff := &User{}
	for _, c := range []struct {
		method, module, action string
		user                   *User
		want                   int
	}{
		{"GET", "roles", "list", staff, 403},
		{"POST", "roles", "role", staff, 403},
		{"POST", "roles", "assign", staff, 403},
		{"POST", "roles", "department", staff, 403},
		{"GET", "roles", "matrix", nil, 401},
		{"GET", "audit", "list", nil, 403},
		{"GET", "audit", "list", staff, 403},
		{"POST", "audit", "list", &User{Owner: true}, 404},
	} {
		_, err := local.team(nil, operations.Request{Method: c.method}, c.module, c.action, c.user, nil)
		if err == nil || failed(err).Status != c.want {
			t.Errorf("guard on %s/%s", c.module, c.action)
		}
	}
}
