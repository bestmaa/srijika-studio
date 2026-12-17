package queue

import "testing"

func TestLossyPayload(t *testing.T) {
	type body struct {
		Name    string
		private int
	}
	q, err := New[body](Config{})
	expect(t, err, nil)
	j := Job[body]{"a", body{"test", 1}, maxTimeMS, 1}
	expect(t, q.Enqueue(t.Context(), j), ErrInvalid)
	j.Payload = body{string([]byte{255}), 0}
	expect(t, q.Enqueue(t.Context(), j), ErrInvalid)
}
