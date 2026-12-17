package cache

import (
	"testing"
	"time"
)

func TestNeverReuseFailures(t *testing.T) {
	for _, provider := range bindings() {
		r := New(provider, time.Minute)
		s := source{value: "hidden", err: unavailable}
		row, err := r.Read(t.Context(), order, permit(scoped()), s.load)
		if row != nil || err != unavailable {
			t.Fatal(row, err)
		}
		s.err = nil
		s.value = "ok"
		if get(t, r, order, scoped(), s.load)["note"] != "ok" {
			t.Fatal("cached a failure")
		}
		row, err = r.Read(t.Context(), order, denied, s.load)
		if row != nil || err != unavailable || s.calls != 2 {
			t.Fatal(row, err, s.calls)
		}
		if get(t, r, order, scoped(), s.load)["note"] != "ok" || s.calls != 2 {
			t.Fatal("stale decision")
		}
	}
}
