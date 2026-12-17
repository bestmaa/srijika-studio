package cache

import (
	"testing"
	"time"
)

func checkKey(t *testing.T, p Provider, k Key, hit bool) {
	t.Helper()
	item, ok, err := p.Read(t.Context(), k)
	if err != nil || ok != hit || (hit && item.Values["id"] != 1) {
		t.Fatal(item, ok, err)
	}
}

func TestProviderOnlyReceivesAllowedFields(t *testing.T) {
	for _, p := range bindings() {
		r := New(p, time.Minute)
		s := source{value: "ready"}
		get(t, r, order, scoped(), s.load)
		k := r.sample(order).key(scoped())
		item, ok, err := p.Read(t.Context(), k)
		if err != nil || !ok || len(item.Values) != 1 || item.Values["note"] != "ready" {
			t.Fatal(item, ok, err)
		}
	}
}
