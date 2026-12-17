package queue

import (
	"context"
	"testing"
)

func TestDrain(t *testing.T) {
	q := jobs(t, "a", "b", "c")
	worker, stop := context.WithCancel(t.Context())
	defer stop()
	gate := newGate(t)
	done := make(chan error, 1)
	go func() { done <- Run(worker, q, 4, 0, gate.hold) }()
	gate.wait(t)
	gate.wait(t)
	state(t, q, "c", Pending)
	idle(t, q)
	stop()
	select {
	case <-done:
		t.Fatal("accepted jobs not drained")
	default:
	}
	gate.open()
	wait(t, done)
	state(t, q, "a", Done)
	state(t, q, "b", Done)
	state(t, q, "c", Pending)
}
