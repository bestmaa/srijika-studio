package queue

import (
	"testing"
	"time"
)

func (g *gate) wait(t *testing.T) {
	t.Helper()
	select {
	case <-g.started:
	case <-time.After(2 * time.Second):
		t.Fatal("worker did not start")
	}
}
