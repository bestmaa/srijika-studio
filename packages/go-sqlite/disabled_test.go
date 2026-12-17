//go:build !cgo

package sqlite

import (
	"path/filepath"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
)

func TestUnavailable(t *testing.T) {
	root := t.TempDir()
	write(t, filepath.Join(root, configName), `{"version":1,"driver":"sqlite"}`)
	if _, err := Open(t.Context(), root, postgres.Settings{}); err != storage.ErrConfiguration {
		t.Fatal(err)
	}
}
