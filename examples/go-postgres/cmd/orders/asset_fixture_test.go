package main

import (
	"os"
	"path/filepath"
	"testing"
)

const assetMetadata = `{"version":1,"mount":"/shop/desk","brand":"Srijika Studio"}`

func assetFixture(t *testing.T) string {
	dir := t.TempDir()
	t.Setenv("SRIJIKA_ADMIN_DIST", dir)
	for _, name := range []string{"index.html", "admin.js", "admin.css", ".private", "other.txt"} {
		writeBuild(t, dir, name, name)
	}
	writeBuild(t, dir, "admin.json", assetMetadata)
	return dir
}

func writeBuild(t *testing.T, dir, name, data string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
}
