package main

import (
	"path/filepath"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-files"
)

func providers(t *testing.T) []files.Provider {
	t.Helper()
	local, err := files.OpenLocal(filepath.Join(t.TempDir(), "private"), 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { local.Close() })
	return []files.Provider{local, replacement()}
}
