package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestReleasePath(t *testing.T) {
	dir := t.TempDir()
	pin := filepath.Join(dir, "approved.json")
	raw := "[[\"000001\",\"" + testChecksum + "\"]]"
	if err := os.WriteFile(pin, []byte(raw), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := historyFile(pin); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{dir, "approved.json", filepath.Join(dir, "missing")} {
		if _, err := historyFile(bad); err != historyError {
			t.Fatal("expected rejection")
		}
	}
	link := filepath.Join(dir, "link")
	if os.Symlink(pin, link) == nil {
		if _, err := historyFile(link); err != historyError {
			t.Fatal("expected regular file")
		}
	}
}
