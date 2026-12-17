package cache

import (
	"testing"
	"time"
)

func TestIsolateKeys(t *testing.T) {
	for _, provider := range bindings() {
		r := New(provider, time.Minute)
		s := source{}
		test := func(id string, rec Record, scope Scope) {
			s.value = id
			if got := get(t, r, rec, scope, s.load)["note"]; got != id {
				t.Fatal(got, id)
			}
		}
		test("first", order, scoped())
		test("tenant", Record{"west", "orders", "27"}, scoped())
		test("resource", Record{"west", "tickets", "27"}, scoped())
		test("record", Record{"west", "tickets", "28"}, scoped())
		user := scoped()
		user.Actor = "tom"
		test("actor", order, user)
		user.Policy = "orders.read/v2"
		test("policy", order, user)
		user.Fields = append(user.Fields, "total")
		test("projection", order, user)
	}
}
