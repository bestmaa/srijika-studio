package main

import (
	"context"
	"fmt"
	"time"

	"github.com/bestmaa/srijika-studio/packages/go-cache"
)

func main() {
	run("disabled", nil)
	run("memory", cache.NewMemory(64))
	run("slots", cache.NewSlots(64))
}

func run(name string, provider cache.Provider) {
	s := newOrders(provider)
	if err := s.workflow(context.Background()); err != nil {
		panic(err)
	}
	fmt.Printf("%s: order 27 ready, %d source reads\n", name, s.loads)
}

func newOrders(provider cache.Provider) *orders {
	return &orders{
		reader: cache.New(provider, time.Minute), status: "preparing",
		record: cache.Record{Tenant: "restaurant", Resource: "orders", ID: "27"},
	}
}
