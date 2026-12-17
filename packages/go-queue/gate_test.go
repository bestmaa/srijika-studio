package queue

import (
	"context"
	"sync"
	"testing"
)

type gate struct {
	started chan bool
	release chan bool
	open    func()
}

func newGate(t *testing.T) *gate {
	g := &gate{started: make(chan bool, 4), release: make(chan bool)}
	g.open = sync.OnceFunc(func() { close(g.release) })
	t.Cleanup(g.open)
	return g
}
func (g *gate) hold(ctx context.Context, _ string, _ string) error {
	g.started <- true
	select {
	case <-g.release:
		return ctx.Err()
	case <-ctx.Done():
		return ctx.Err()
	}
}
