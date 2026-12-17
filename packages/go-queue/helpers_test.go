package queue

import "testing"

func state(t *testing.T, s *Store[string], id string, want State) {
	t.Helper()
	got, err := s.Status(t.Context(), id)
	expect(t, err, nil)
	if got != want {
		t.Fatalf("got %s, expected %s", got, want)
	}
}
func idle(t *testing.T, s Queue[string]) {
	t.Helper()
	_, err := s.Claim(t.Context())
	expect(t, err, ErrEmpty)
}
func reopen(t *testing.T, path string, now *int64) *Store[string] {
	t.Helper()
	s, err := Open[string](path, Config{Concurrency: 1, LeaseMS: 10, NowMS: func() int64 { return *now }})
	expect(t, err, nil)
	t.Cleanup(func() { expect(t, s.Close(), nil) })
	return s
}
