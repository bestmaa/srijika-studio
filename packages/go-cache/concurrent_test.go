package cache

import (
	"sync"
	"testing"
	"time"
)

func TestConcurrentReadsAndChanges(t *testing.T) {
	for _, p := range bindings() {
		r := New(p, time.Minute)
		var group sync.WaitGroup
		for _, actor := range []string{"a", "b", "a:b", "b:a", "a:b:c"} {
			group.Go(func() {
				s := source{value: actor}
				access := scoped()
				access.Actor = actor
				for i := 0; i < 40; i++ {
					row, err := r.Read(t.Context(), order, permit(access), s.load)
					invalidated := r.Invalidate(t.Context(), order)
					if err != nil || row["note"] != actor || invalidated != nil {
						t.Error(row, err, invalidated)
					}
				}
			})
		}
		group.Wait()
	}
}
