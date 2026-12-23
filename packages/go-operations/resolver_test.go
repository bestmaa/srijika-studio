package operations

import (
	"context"
	"strings"
	"testing"
)

func resolved(t *testing.T, actor *Actor, policy Policy) *Service {
	t.Helper()
	alias := strings.Replace(catalogRow, "/api/orders", "/api/tickets", 1)
	r, err := Parse([]byte("[" + catalogRow + "," + alias + "," + slashRow() + "]"))
	if err != nil {
		t.Fatal(err)
	}
	s, err := r.New(blockedDB{}, Hooks{
		Authenticate: login,
		Resolve:      func(context.Context, Request) (Actor, error) { return *actor, nil },
		Policies:     map[string]Policy{"reader": policy},
	})
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func only(path string) func(string, string) bool {
	return func(method, p string) bool { return method == "GET" && p == path }
}
