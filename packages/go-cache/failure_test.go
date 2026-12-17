package cache

import (
	"testing"
	"time"
)

func TestCleanupFailureCannotReviveStaleEntries(t *testing.T) {
	for _, provider := range bindings() {
		p := &outage{Provider: provider}
		r := New(p, time.Minute)
		s := source{value: "old"}
		s.expect(t, r, "old")
		p.down = true
		s.expect(t, r, "read and write unavailable")
		if err := r.Invalidate(t.Context(), order); err != unavailable {
			t.Fatal(err)
		}
		p.down = false
		s.expect(t, r, "committed")
		s.expect(t, r, "committed")
		if s.calls != 3 {
			t.Fatal(s.calls)
		}
		r = New(p, time.Minute)
		s.expect(t, r, "new reader")
	}
}
