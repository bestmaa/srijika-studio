package operations

import (
	"context"
	"testing"
)

func TestPolicyDeniedBeforeDispatch(t *testing.T) {
	r := catalog(t)
	hooks := Hooks{Authenticate: login,
		Policies: map[string]Policy{"reader": func(ctx context.Context, c Call) (Scope, error) { return Scope{}, Denied() }}}
	s, err := r.New(blockedDB{}, hooks)
	if err != nil {
		t.Fatal(err)
	}
	delete(hooks.Policies, "reader")
	ctx, cancel := context.WithCancel(t.Context())
	req := Request{Method: "GET", Path: "/api/orders/bad"}
	if s.Dispatch(ctx, req).Status != 403 {
		t.Fatal("denial must precede identifier validation and storage")
	}
	cancel()
	if s.Dispatch(ctx, req).Status != 504 {
		t.Fatal("cancelled before lookup")
	}
}
