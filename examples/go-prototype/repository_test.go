package main

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
)

func TestUniqueInserts(t *testing.T) {
	store := repository{rows: make(map[string]row)}
	var writes atomic.Int32
	var wg sync.WaitGroup
	for i := range 32 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if store.insert(context.Background(), "a", row{"index": i}) {
				writes.Add(1)
			}
			if store.lookup("a") == nil {
				t.Error("Missing row after insert")
			}
		}()
	}
	wg.Wait()
	if writes.Load() != 1 {
		t.Fatal("Duplicate inserts replaced an existing row")
	}
}
