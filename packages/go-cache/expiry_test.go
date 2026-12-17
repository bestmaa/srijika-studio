package cache

import (
	"testing"
	"time"
)

func TestExpiryAndCopies(t *testing.T) {
	for _, provider := range bindings() {
		now := time.Unix(10, 0)
		r := New(provider, time.Minute)
		r.now = func() time.Time { return now }
		s := source{value: "first"}
		read := func() Row { return get(t, r, order, scoped(), s.load) }
		read()["note"] = "corrupted"
		s.value = "second"
		now = now.Add(time.Minute - time.Nanosecond)
		if row := read(); row["note"] != "first" || len(row) != 1 {
			t.Fatal(row)
		}
		read()["note"] = "corrupted"
		if read()["note"] != "first" || s.calls != 1 {
			t.Fatal(s.calls)
		}
		now = now.Add(time.Nanosecond)
		if read()["note"] != "second" || s.calls != 2 {
			t.Fatal(s.calls)
		}
	}
}
