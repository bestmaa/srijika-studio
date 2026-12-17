package cache

import (
	"testing"
	"time"
)

func TestFillCompletingAfterInvalidation(t *testing.T) {
	for _, provider := range bindings() {
		b := &blocking{Provider: provider, entered: make(chan struct{}), resume: make(chan struct{})}
		r := New(b, time.Minute)
		s := source{value: "old"}
		done := make(chan error, 1)
		go func() {
			_, err := r.Read(t.Context(), order, permit(scoped()), s.load)
			done <- err
		}()
		<-b.entered
		err := r.Invalidate(t.Context(), order)
		close(b.resume)
		if err != nil || <-done != nil {
			t.Fatal("invalidating during write failed")
		}
		s.value = "new"
		if get(t, r, order, scoped(), s.load)["note"] != "new" {
			t.Fatal("late fill reused")
		}
	}
}
