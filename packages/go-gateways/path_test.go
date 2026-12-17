package gateways

import (
	"os"
	"path/filepath"
	"testing"
)

func TestWorkerConfinement(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "worker.exe")
	if err := os.WriteFile(path, []byte("fixture"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(path, filepath.Join(root, "link.exe")); err != nil {
		t.Skip(err)
	}
	if err := os.Symlink(root, filepath.Join(root, "linked")); err != nil {
		t.Fatal(err)
	}
	doc := spec("native", 500)
	for _, name := range []string{"", ".", "link.exe", "linked/worker.exe", "sub/../worker.exe", "../worker.exe", path} {
		bindings := map[string]Binding{"shipping": {Executables: map[string]string{Platform(): name}}}
		if _, err := New(root, doc, bindings); err == nil {
			t.Error(name)
		}
	}
	swapped(t, root, path, doc)
}
