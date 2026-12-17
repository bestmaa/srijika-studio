package gateways

import (
	"context"
	"testing"
)

func TestOperationIsolation(t *testing.T) {
	c := client(t, "", spec("http", 1000), Binding{URL: "http://127.0.0.1:1"})
	for _, op := range []string{"orders.read", "orders.quote.extra", "items.quote", ""} {
		_, err := c.ForOperation(op).Call(t.Context(), "shipping", weight(250))
		if Status(err) != 403 {
			t.Fatal(op, err)
		}
	}
	call := c.ForOperation("orders.quote").Call
	if _, err := call(t.Context(), "unknown", weight(250)); Status(err) != 403 {
		t.Fatal(err)
	}
	for _, input := range []map[string]any{nil, {}, weight(true), weight("2"), weight(nil), weight(0.1), weight(safe + 1), {"grams": 2, "other": true}} {
		if _, err := call(t.Context(), "shipping", input); Status(err) != 400 {
			t.Fatal(input, err)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := call(ctx, "shipping", weight(250)); Status(err) != 504 {
		t.Fatal(err)
	}
}
