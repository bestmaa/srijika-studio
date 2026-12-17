package main

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-queue"
)

func TestProviderChange(t *testing.T) {
	if err := run(); err != nil {
		t.Fatal(err)
	}
}

func memory(t *testing.T) *queue.Store[notice] {
	t.Helper()
	q, err := queue.New[notice](queue.Config{})
	if err != nil {
		t.Fatal(err)
	}
	return q
}
func submitNotice(t *testing.T, q queue.Queue[notice]) {
	t.Helper()
	if err := submit(t.Context(), q); err != nil {
		t.Fatal(err)
	}
}
