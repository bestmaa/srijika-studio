package identity

import (
	"slices"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestRoleInputLimits(t *testing.T) {
	local := &Local{}
	invalid := []any{nil, "role", []any{true}, slices.Repeat([]any{"admin.graph"}, 11)}
	for _, value := range invalid {
		body := storage.Row{"name": "Service", "permissions": value}
		if _, err := local.saveRole(nil, body, &User{Owner: true}); err != invalidTeamInput() {
			t.Fatal("invalid permission list must fail before updating grants")
		}
	}
	for _, n := range []int{40, 41} {
		roles, err := distinctNames(slices.Repeat([]any{"Service"}, n), 40)
		if n == 40 && (err != nil || !slices.Equal(roles, []string{"Service"})) {
			t.Fatal("valid assignment dropped")
		}
		if n == 41 && err != invalidTeamInput() {
			t.Fatal("role limit must apply before deduplication")
		}
	}
}
