package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAdminAssetsBounded(t *testing.T) {
	dir := assetFixture(t)
	bad := func() {
		if _, err := (&app{admin: true}).static(nil); err != invalidDist {
			t.Fatal(err)
		}
	}
	writeBuild(t, dir, "admin.json", assetMetadata+strings.Repeat(" ", 4096))
	bad()
	writeBuild(t, dir, "admin.json", assetMetadata)
	writeBuild(t, dir, "admin.js", strings.Repeat("a", 1<<20+1))
	bad()
	path := filepath.Join(dir, "admin.js")
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(dir, ".private"), path); err != nil {
		t.Skip(err)
	}
	bad()
}
