package main

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-cache"
)

func TestConfirmedWritesOnly(t *testing.T) {
	for _, provider := range []cache.Provider{cache.NewMemory(16), cache.NewSlots(16)} {
		s := newOrders(provider)
		user := account{id: "sam", route: true, department: "lunch"}
		if _, err := s.read(t.Context(), user); err != nil {
			t.Fatal(err)
		}
		if err := s.change(t.Context(), "ready", false); err != rolledBack {
			t.Fatal(err)
		}
		row, err := s.read(t.Context(), user)
		if err != nil || row["status"] != "preparing" || s.loads != 1 {
			t.Fatal(row, err, s.loads)
		}
		if err := s.change(t.Context(), "ready", true); err != nil {
			t.Fatal(err)
		}
		row, err = s.read(t.Context(), user)
		if err != nil || row["status"] != "ready" || s.loads != 2 {
			t.Fatal(row, err, s.loads)
		}
	}
}
