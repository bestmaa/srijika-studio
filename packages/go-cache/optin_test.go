package cache

import (
	"testing"
	"time"
)

func TestRequiresOptInAndCompleteScope(t *testing.T) {
	r := New(NewMemory(8), time.Minute)
	bypass := func(r *Reader, rec Record, scope Scope, value any) {
		s := source{value: value}
		get(t, r, rec, scope, s.load)
		get(t, r, rec, scope, s.load)
		if s.calls != 2 {
			t.Fatal("unexpected cache hit", rec, scope)
		}
	}
	bypass(New(nil, time.Second), order, scoped(), "fresh")
	bypass(New(NewMemory(1), 0), order, scoped(), "fresh")
	bypass(r, Record{"", "orders", "27"}, scoped(), "fresh")
	bypass(r, order, Scope{"lee", "orders.read", []string{"secret"}, false}, "fresh")
	bypass(r, order, Scope{"", "orders.read", []string{"note"}, true}, "fresh")
	bypass(r, order, Scope{"lee", " ", []string{"note"}, true}, "fresh")
	bypass(r, order, Scope{"lee", "orders.read", nil, true}, "fresh")
	bypass(r, order, scoped(), []byte("mutable"))
}
