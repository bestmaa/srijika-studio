package gateways

import "context"

func (b Bound) Call(parent context.Context, name string, input map[string]any) (map[string]any, error) {
	if b.client == nil {
		return nil, denied
	}
	g := b.client.entries[name]
	if g == nil || !g.operations[b.operation] {
		return nil, denied
	}
	ctx, end := b.client.start(parent, g)
	if end == nil {
		return nil, busy
	}
	defer end()
	return g.request(ctx, name, input)
}
