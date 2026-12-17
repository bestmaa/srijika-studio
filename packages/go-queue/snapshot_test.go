package queue

import (
	"os"
	"path/filepath"
	"testing"
)

func TestRestartPendingWrite(t *testing.T) {
	path := filepath.Join(t.TempDir(), "jobs")
	now := int64(10)
	q := reopen(t, path, &now)
	_, err := Open[string](path, Config{})
	expect(t, err, ErrUnavailable)
	expect(t, q.Enqueue(t.Context(), job("a")), nil)
	expect(t, q.Close(), nil)
	partial := filepath.Join(path, pendingFile)
	expect(t, os.WriteFile(partial, []byte("{"), 0600), nil)
	q = reopen(t, path, &now)
	if _, err = os.Stat(partial); !os.IsNotExist(err) {
		t.Fatal("stale staging file")
	}
	state(t, q, "a", Pending)
	info, err := os.Lstat(filepath.Join(path, stateFile))
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatal("snapshot mode")
	}
}
