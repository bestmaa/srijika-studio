package operations

import (
	"context"
	"testing"
)

func TestCapabilityGrants(t *testing.T) {
	actor := Actor{Principal: "desk", Account: &Account{ID: "desk"}}
	s := resolved(t, &actor, func(_ context.Context, c Call) (Scope, error) {
		c.Account.ID = "changed"
		return Scope{}, nil
	})
	ctx := t.Context()
	if s.Capabilities(ctx, "desk", "", "").Status != 403 {
		t.Fatal("string bypassed resolver")
	}
	actor.Permit = func(m, p string) bool { return p == "/api/tickets/:id" }
	hidden := s.CapabilitiesFor(ctx, actor, "", "")
	if hidden.Status != 200 || len(hidden.Body.(map[string]any)) != 0 {
		t.Fatal(hidden)
	}
	actor.Permit = func(m, p string) bool { return m == "GET" && p == "/api/orders/:id" }
	shown := s.CapabilitiesFor(ctx, actor, "", "")
	if shown.Status != 200 || shown.Body.(map[string]any)["orders"] == nil || actor.Account.ID != "desk" {
		t.Fatal(shown)
	}
}
