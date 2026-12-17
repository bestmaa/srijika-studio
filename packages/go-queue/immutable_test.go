package queue

import "testing"

func TestImmutablePayload(t *testing.T) {
	ctx := t.Context()
	type body map[string]string
	q, err := New[body](Config{NowMS: func() int64 { return 0 }})
	expect(t, err, nil)
	j := Job[body]{"id", body{"order": "42"}, 100, 3}
	expect(t, q.Enqueue(ctx, j), nil)
	j.Payload["order"] = "43"
	expect(t, q.Enqueue(ctx, j), ErrConflict)
	a, err := q.Claim(ctx)
	expect(t, err, nil)
	if a.Payload["order"] != "42" {
		t.Fatal("enqueue aliased caller data")
	}
	a.Payload["order"] = "99"
	expect(t, q.Retry(ctx, a.Token, 0), nil)
	b, err := q.Claim(ctx)
	expect(t, err, nil)
	if b.Payload["order"] != "42" {
		t.Fatal("claim aliased persisted data")
	}
}
