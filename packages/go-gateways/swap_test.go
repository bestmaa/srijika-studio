package gateways

import (
	"os"
	"testing"
)

func swapped(t *testing.T, root, path string, doc []byte) {
	b := Binding{Executables: map[string]string{Platform(): "worker.exe"}}
	c := client(t, root, doc, b)
	if err := os.Rename(path, path+".old"); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(path+".old", path); err != nil {
		t.Fatal(err)
	}
	_, err := c.ForOperation("orders.quote").Call(t.Context(), "shipping", weight(2))
	if Status(err) != 502 {
		t.Fatal(err)
	}
}
