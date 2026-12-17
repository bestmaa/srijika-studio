package gateways

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestWorker(t *testing.T) {
	t.Setenv("SHIPPING_SECRET", "private")
	root := t.TempDir()
	path := filepath.Join(root, "worker.exe")
	build := exec.Command("go", "build", "-o", path, "./testdata")
	if log, err := build.CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, log)
	}
	b := Binding{Executables: map[string]string{Platform(): "worker.exe"}}
	c := client(t, root, spec("native", 5000), b)
	checkWorker(t, c)
	interrupt(t, c, root)
	deadline(t, root, b)
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if _, err := c.ForOperation("orders.quote").Call(t.Context(), "shipping", weight(10)); Status(err) != 503 {
		t.Fatal(err)
	}
}
