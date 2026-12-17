package queue

import (
	"os"
	"path/filepath"
	"testing"
)

func TestRefusesUnrelatedStagingPath(t *testing.T) {
	path := filepath.Join(t.TempDir(), "private")
	other := filepath.Join(path, pendingFile)
	expect(t, os.MkdirAll(other, 0700), nil)
	_, err := Open[string](path, Config{})
	expect(t, err, ErrUnavailable)
	if info, err := os.Lstat(other); err != nil || !info.IsDir() {
		t.Fatal("staging directory was removed")
	}
}
