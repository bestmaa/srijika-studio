package operations

import (
	"strings"
	"testing"
)

func TestGuardRegistration(t *testing.T) {
	alias := strings.Replace(catalogRow, "/api/orders/", "/api/tickets/", 1)
	list := func(a string) string { return catalogRow + "," + a }
	for _, raw := range []string{
		"", alias, list(catalogRow), list(strings.Replace(alias, "reader", "writer", 1)),
		list(strings.Replace(alias, ":id", "fixed", 1)),
		strings.Replace(catalogRow, "primary", "writable", 1),
		strings.Replace(catalogRow, "orders", "orders;", 1),
	} {
		if _, err := Parse([]byte("[" + raw + "]")); err == nil {
			t.Fatalf("accepted %s", raw)
		}
	}
	r, err := Parse([]byte("[" + list(alias) + "]"))
	if err != nil {
		t.Fatal(err)
	}
	ops := r.Operations()
	ops[1].Policy = "editor"
	if r.Operations()[1].Policy != "reader" {
		t.Fatal("shared mutable routing metadata")
	}
}
