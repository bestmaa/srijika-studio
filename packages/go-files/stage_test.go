package files

import (
	"io"
	"os"
	"path/filepath"
	"testing"
)

func TestStageReplaced(t *testing.T) {
	local, path := store(t, 0)
	source := reader(func(buf []byte) (int, error) {
		entries, err := os.ReadDir(path)
		if err != nil || len(entries) != 1 {
			t.Fatal(entries, err)
		}
		temp := filepath.Join(path, entries[0].Name())
		if err := os.Remove(temp); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(temp, []byte("swap"), 0600); err != nil {
			t.Fatal(err)
		}
		return copy(buf, "data"), io.EOF
	})
	if _, err := local.Put(t.Context(), key, source); err != ErrUnavailable {
		t.Fatal(err)
	}
	empty(t, path)
}
