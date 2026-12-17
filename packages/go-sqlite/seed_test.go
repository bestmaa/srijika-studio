package sqlite

import (
	"net/url"
	"os"
	"path/filepath"
	"testing"
)

func check(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func write(t *testing.T, path, text string) {
	check(t, os.MkdirAll(filepath.Dir(path), 0700))
	check(t, os.WriteFile(path, []byte(text), 0600))
}

func fixtureDSN(dir string) string {
	file := url.URL{Scheme: "file", Path: filepath.Join(dir, "data.sqlite")}
	return file.String()
}
