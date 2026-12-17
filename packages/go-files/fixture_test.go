package files

import (
	"os"
	"path/filepath"
	"testing"
)

const key = "83fa5a9e-301f-4def-b3dd-ec81b93d3096"

func store(t *testing.T, limit int64) (*Local, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "objects")
	local, err := OpenLocal(path, limit)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := local.Close(); err != nil {
			t.Error(err)
		}
	})
	return local, path
}

func empty(t *testing.T, path string) {
	t.Helper()
	all, err := os.ReadDir(path)
	if err != nil || len(all) > 0 {
		t.Fatalf("Expected empty directory, got %v (%v)", all, err)
	}
}
