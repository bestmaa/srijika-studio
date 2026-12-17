package gateways

import "context"

func (c *Client) start(parent context.Context, g *gateway) (context.Context, func()) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed || g.active >= g.concurrency {
		return nil, nil
	}
	ctx, cancel := context.WithTimeout(parent, g.timeout)
	c.active[ctx] = cancel
	g.active++
	c.calls.Add(1)
	return ctx, func() {
		cancel()
		c.mu.Lock()
		delete(c.active, ctx)
		g.active--
		c.mu.Unlock()
		c.calls.Done()
	}
}
