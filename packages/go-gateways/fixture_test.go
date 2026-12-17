package gateways

import (
	"fmt"
	"testing"
)

const manifest = `{"version":1,"gateways":{"shipping":{"mode":"%s","operations":["orders.quote"],
 "input":{"grams":"integer"},"output":{"cents":"integer"},"timeoutMs":%d}}}`

func spec(mode string, timeout int) []byte {
	return []byte(fmt.Sprintf(manifest, mode, timeout))
}

func client(t *testing.T, root string, doc []byte, binding Binding) *Client {
	t.Helper()
	c, err := New(root, doc, map[string]Binding{"shipping": binding})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(c.Close)
	return c
}

func weight(grams any) map[string]any {
	return map[string]any{"grams": grams}
}
