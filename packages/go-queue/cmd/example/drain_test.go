package main

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-queue"
)

func TestDrainCommitsFinalAcknowledgement(t *testing.T) {
	q := memory(t)
	defer q.Close()
	submitNotice(t, q)
	// deliver stops the worker from inside its handler, before the final Ack.
	if err := deliver(t.Context(), q); err != nil {
		t.Fatal(err)
	}
	state, err := q.Status(t.Context(), "order:42:ready:sam")
	if err != nil || state != queue.Done {
		t.Fatal(state, err)
	}
}
