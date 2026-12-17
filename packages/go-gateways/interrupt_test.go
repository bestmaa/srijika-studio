package gateways

import (
	"context"
	"testing"
)

func interrupt(t *testing.T, c *Client, root string) {
	call := c.ForOperation("orders.quote").Call
	for _, closeClient := range []bool{false, true} {
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		result := make(chan error, 1)
		go func() { _, err := call(ctx, "shipping", weight(-5)); result <- err }()
		pid := started(t, root)
		if _, err := call(ctx, "shipping", weight(10)); Status(err) != 503 {
			t.Fatal(err)
		}
		if closeClient {
			c.Close()
		} else {
			cancel()
		}
		wait(t, result)
		reaped(t, pid)
	}
}
