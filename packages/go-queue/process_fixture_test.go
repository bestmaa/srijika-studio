package queue

import (
	"os"
	"testing"
)

func abruptExit(t *testing.T, path string) {
	now := int64(10)
	q := reopen(t, path, &now)
	expect(t, q.Enqueue(t.Context(), job("one")), nil)
	expect(t, q.Enqueue(t.Context(), job("two")), nil)
	claim(t, q)
	os.Exit(0)
}

func recovered(t *testing.T, path string) {
	now := int64(15)
	q := reopen(t, path, &now)
	state(t, q, "one", Leased)
	state(t, q, "two", Pending)
	now = 21
	state(t, q, "one", Pending)
	for _, id := range []string{"two", "one"} {
		a := claim(t, q)
		if a.ID != id {
			t.Fatal(a.ID)
		}
		expect(t, q.Ack(t.Context(), a.Token), nil)
	}
}
