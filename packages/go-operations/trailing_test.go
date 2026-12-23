package operations

import (
	"context"
	"strings"
	"testing"
)

func slashRow() string {
	return strings.Replace(catalogRow, `"/api/orders/:id"`, `"/api/orders/:id/","preserveTrailingSlash":true`, 1)
}

func TestExactAliasGrants(t *testing.T) {
	actor := Actor{Principal: "desk"}
	var calls []Call
	s := resolved(t, &actor, func(_ context.Context, c Call) (Scope, error) {
		calls = append(calls, c)
		return Scope{}, Denied()
	})
	req := Request{Method: "GET", Path: "/api/orders/00000000-0000-0000-0000-000000000000/"}
	for _, permit := range []func(string, string) bool{only("/api/orders/:id"), only("/api/orders/:id/")} {
		actor.Permit = permit
		if s.Dispatch(t.Context(), req).Status != 403 || len(calls) != 0 {
			t.Fatal("missing grant")
		}
	}
	actor.Permit = func(m, p string) bool { return m == "GET" }
	if s.Dispatch(t.Context(), req).Status != 403 || len(calls) != 1 || calls[0].Path != "/api/orders/:id/" || calls[0].Canonical != "/api/orders/:id" {
		t.Fatal("missing alias or canonical path")
	}
}
