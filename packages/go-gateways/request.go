package gateways

import "context"

func (g *gateway) request(ctx context.Context, name string, input map[string]any) (map[string]any, error) {
	values, ok := g.input.validate(input)
	if !ok {
		return nil, invalid
	}
	id, body, err := frame(name, values)
	if err != nil {
		return nil, err
	}
	if ctx.Err() != nil {
		return nil, cancelled
	}
	raw, err := g.send(ctx, body)
	if ctx.Err() != nil {
		return nil, cancelled
	}
	if err != nil {
		return nil, err
	}
	return g.reply(raw, id)
}
