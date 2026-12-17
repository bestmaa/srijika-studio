package queue

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestModifiedSnapshot(t *testing.T) {
	path := filepath.Join(t.TempDir(), "jobs")
	now := int64(10)
	q := reopen(t, path, &now)
	expect(t, q.Enqueue(t.Context(), job("a")), nil)
	expect(t, q.Close(), nil)
	_, err := Open[int](path, Config{})
	expect(t, err, ErrUnavailable)
	file := filepath.Join(path, stateFile)
	data, err := os.ReadFile(file)
	expect(t, err, nil)
	modified := bytes.Replace(data, []byte("ready"), []byte("other"), 1)
	expect(t, os.WriteFile(file, modified, 0600), nil)
	_, err = Open[string](path, Config{})
	expect(t, err, ErrUnavailable)
}
