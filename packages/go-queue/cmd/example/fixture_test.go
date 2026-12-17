package main

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-queue"
)

func open(t *testing.T, path string, now *int64) *queue.Store[notice] {
	t.Helper()
	cfg := queue.Config{NowMS: func() int64 { return *now }}
	q, err := queue.Open[notice](path, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { q.Close() })
	return q
}
func send(t *testing.T, q queue.Queue[notice], box *inbox) queue.Lease[notice] {
	t.Helper()
	event, err := q.Claim(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if err = box.send(t.Context(), event.ID, event.Payload); err != nil {
		t.Fatal(err)
	}
	return event
}
