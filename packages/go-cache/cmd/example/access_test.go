package main

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-cache"
)

func TestLiveAccess(t *testing.T) {
	for _, provider := range []cache.Provider{nil, cache.NewMemory(16), cache.NewSlots(16)} {
		s := newOrders(provider)
		who := account{id: "sam", route: true, department: "lunch", totals: true}
		row, err := s.read(t.Context(), who)
		if err != nil || len(row) != 3 || row["total"] != int32(12) {
			t.Fatal(row, err)
		}
		who.route = false
		denied(t, s, who)
		who.route = true
		who.department = "dinner"
		denied(t, s, who)
		who.department = "lunch"
		who.totals = false
		row, err = s.read(t.Context(), who)
		if err != nil || len(row) != 2 || row["id"] != "27" || row["status"] != "preparing" {
			t.Fatal(row, err)
		}
	}
}
