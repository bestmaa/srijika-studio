package gateways

import "testing"

func checkWorker(t *testing.T, c *Client) {
	call := c.ForOperation("orders.quote").Call
	for i := -1; i >= -4; i-- {
		if _, err := call(t.Context(), "shipping", weight(i)); Status(err) != 502 {
			t.Errorf("%v: %v", i, err)
		}
	}
	data, err := call(t.Context(), "shipping", weight(int32(250)))
	if err != nil || data["cents"] != int64(125) {
		t.Fatal(data, err)
	}
}

func deadline(t *testing.T, root string, b Binding) {
	c := client(t, root, spec("native", 150), b)
	_, err := c.ForOperation("orders.quote").Call(t.Context(), "shipping", weight(-5))
	if Status(err) != 504 {
		t.Fatal(err)
	}
}
