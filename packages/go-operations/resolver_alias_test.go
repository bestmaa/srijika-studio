package operations

import (
	"context"
	"testing"
)

func TestResolveBeforePolicy(t *testing.T) {
	actor := Actor{Principal: "desk"}
	calls := 0
	s := resolved(t, &actor, func(_ context.Context, c Call) (Scope, error) {
		calls++
		if c.Principal != "desk" || c.Path != "/api/tickets/:id" || c.Canonical != "/api/orders/:id" {
			t.Fatal(c)
		}
		return Scope{}, Denied()
	})
	req := Request{Method: "GET", Path: "/api/tickets/00000000-0000-0000-0000-000000000000"}
	for _, permit := range []func(string, string) bool{nil, only("/api/orders/:id"), only("/api/tickets/:id")} {
		actor.Permit = permit
		if s.Dispatch(t.Context(), req).Status != 403 || calls != 0 {
			t.Fatal("missing grant")
		}
	}
	actor.Permit = func(m, p string) bool { return m == "GET" }
	if s.Dispatch(t.Context(), req).Status != 403 || calls != 1 {
		t.Fatal("check both grants before policy")
	}
}
