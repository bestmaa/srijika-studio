package main

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-cache"
)

func TestOrders(t *testing.T) {
	for _, provider := range []cache.Provider{nil, cache.NewMemory(16), cache.NewSlots(16)} {
		s := newOrders(provider)
		want := 3
		if provider == nil {
			want = 4
		}
		if err := s.workflow(t.Context()); err != nil || s.loads != want {
			t.Fatalf("workflow: %v, loads = %d, expected %d", err, s.loads, want)
		}
	}
}

func denied(t *testing.T, s *orders, who account) {
	t.Helper()
	if row, err := s.read(t.Context(), who); err != forbidden || row != nil {
		t.Fatal(row, err)
	}
}
