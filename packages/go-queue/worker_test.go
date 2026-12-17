package queue

import (
	"testing"
	"time"
)

func jobs(t *testing.T, ids ...string) *Store[string] {
	t.Helper()
	q, err := New[string](Config{Concurrency: 2, LeaseMS: 3000})
	expect(t, err, nil)
	for _, id := range ids {
		j := job(id)
		j.DeadlineMS = time.Now().UnixMilli() + 5000
		expect(t, q.Enqueue(t.Context(), j), nil)
	}
	return q
}

func wait(t *testing.T, ch <-chan error) {
	t.Helper()
	select {
	case err := <-ch:
		expect(t, err, nil)
	case <-time.After(2 * time.Second):
		t.Fatal("worker did not drain")
	}
}
