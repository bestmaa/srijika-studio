package gateways

import (
	"context"
	"time"
)

type transport func(context.Context, []byte) ([]byte, error)

type gateway struct {
	input, output       shape
	operations          map[string]bool
	timeout             time.Duration
	concurrency, active int
	send                transport
}

func bind(root string, value any, b Binding) (*gateway, error) {
	spec, _ := value.(map[string]any)
	g := &gateway{input: fields(spec["input"]), output: fields(spec["output"]), operations: operations(spec["operations"])}
	timeout := limit(spec, "timeoutMs", 3000, 30000)
	g.concurrency = limit(spec, "concurrency", 1, 16)
	if g.input == nil || g.output == nil || g.operations == nil || timeout == 0 || g.concurrency == 0 || !known(spec) {
		return nil, configuration
	}
	g.timeout = time.Duration(timeout) * time.Millisecond
	var err error
	g.send, err = destination(root, spec["mode"], b)
	return g, err
}
