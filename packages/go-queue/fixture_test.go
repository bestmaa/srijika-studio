package queue

import "testing"

func expect(t *testing.T, err, want error) {
	t.Helper()
	if err != want {
		t.Fatalf("got %v, expected %v", err, want)
	}
}

func job(id string) Job[string] {
	return Job[string]{ID: id, Payload: "ready", DeadlineMS: 1000, MaxAttempts: 3}
}

func local(t *testing.T, now *int64) *Store[string] {
	t.Helper()
	s, err := New[string](Config{Concurrency: 1, LeaseMS: 10, NowMS: func() int64 { return *now }})
	expect(t, err, nil)
	return s
}

func claim(t *testing.T, s *Store[string]) Lease[string] {
	t.Helper()
	lease, err := s.Claim(t.Context())
	expect(t, err, nil)
	return lease
}
