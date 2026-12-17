package queue

import "testing"

func TestConcurrentEnqueueAndClaim(t *testing.T) {
	q := jobs(t, "id")
	results := make(chan error, 16)
	for i := 0; i < cap(results); i++ {
		go func() {
			if err := q.Enqueue(t.Context(), job("id")); err != nil {
				results <- err
				return
			}
			_, err := q.Claim(t.Context())
			results <- err
		}()
	}
	wins := 0
	for i := 0; i < cap(results); i++ {
		if err := <-results; err == nil {
			wins++
		} else {
			expect(t, err, ErrEmpty)
		}
	}
	if wins != 1 {
		t.Fatal(wins)
	}
}
