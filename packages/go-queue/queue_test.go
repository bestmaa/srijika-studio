package queue

import (
	"strings"
	"testing"
)

func TestInput(t *testing.T) {
	ctx := t.Context()
	now := int64(40)
	q := local(t, &now)
	for _, id := range []string{"", " ", "bad\n", "x\x7f", string([]byte{255}), strings.Repeat("é", 101)} {
		expect(t, q.Enqueue(ctx, job(id)), ErrInvalid)
	}
	j := job(strings.Repeat("é", 100))
	j.Payload = strings.Repeat("x", 65535)
	expect(t, q.Enqueue(ctx, j), ErrInvalid)
	j.Payload = j.Payload[1:]
	expect(t, q.Enqueue(ctx, j), nil)
	for _, bad := range []Job[string]{{"a", "test", 0, 3}, {"b", "test", 10, 0}, {"c", "test", -1, 1}} {
		expect(t, q.Enqueue(ctx, bad), ErrInvalid)
	}
}
