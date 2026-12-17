package cache

import (
	"context"
	"testing"
)

type source struct {
	value any
	calls int
	err   error
}

func (s *source) load(_ context.Context, _ Record, _ Scope) (Row, error) {
	s.calls++
	return Row{"note": s.value, "total": int32(14), "secret": "private"}, s.err
}

func bindings() []Provider {
	return []Provider{NewMemory(64), NewSlots(64)}
}

func (s *source) expect(t *testing.T, r *Reader, note string) {
	t.Helper()
	s.value = note
	if got := get(t, r, order, scoped(), s.load)["note"]; got != note {
		t.Fatal(got, note)
	}
}

func denied(context.Context, Record) (Scope, error) { return scoped(), unavailable }
