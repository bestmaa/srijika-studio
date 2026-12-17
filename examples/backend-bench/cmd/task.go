package main

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-queue"
)

func task(h host, s batch) (func(int) int64, func()) {
	switch s.Kind {
	case "queue":
		q, err := queue.New[[2]int64](queue.Config{Concurrency: s.Concurrency, NowMS: fixedTime})
		if err != nil {
			return nil, nil
		}
		return func(i int) int64 { return deliver(q, i) }, func() { q.Close() }
	case "gateway":
		return h.quote, func() {}
	default:
		return func(int) int64 { return transform(h.input) }, func() {}
	}
}

func (h host) quote(i int) int64 {
	call := h.client.ForOperation("orders.quote")
	data, err := call.Call(context.Background(), "shipping", map[string]any{"grams": 100 + i%250})
	result, ok := data["cents"].(int64)
	if err != nil || !ok {
		return -1
	}
	return result
}
