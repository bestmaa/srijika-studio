package operations

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestUnknownErrorsAndPolicy(t *testing.T) {
	r := catalog(t)
	hooks := Hooks{Authenticate: login}
	if _, err := r.New(blockedDB{}, hooks); err == nil {
		t.Fatal("missing policy accepted")
	}
	hooks.Policies = map[string]Policy{"reader": func(ctx context.Context, c Call) (Scope, error) {
		delete(c.Fields, "id")
		return Scope{}, errors.New("internal details")
	}}
	s, err := r.New(blockedDB{}, hooks)
	if err != nil {
		t.Fatal(err)
	}
	delete(hooks.Policies, "reader")
	path := strings.Replace("/api/orders/:id", ":id", "00000000-0000-0000-0000-000000000000", 1)
	reply := s.Dispatch(t.Context(), Request{Method: "GET", Path: path})
	if reply.Status != 500 || reply.Body.(map[string]string)["error"] != "Operation failed." || !r.routes[0].Fields["id"].Primary {
		t.Fatal("leaked error or modified route metadata")
	}
}
