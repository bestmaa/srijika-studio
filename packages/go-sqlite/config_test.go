package sqlite

import (
	"path/filepath"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/bestmaa/srijika-studio/packages/go-storage/postgres"
)

func TestDriverRequired(t *testing.T) {
	root := t.TempDir()
	t.Setenv("DATABASE_URL", "")
	for _, body := range []string{"", `{}`, `{"version":2,"driver":"sqlite"}`, `{"version":1,"driver":"pglite"}`} {
		if body != "" {
			write(t, filepath.Join(root, configName), body)
		}
		if db, err := Open(t.Context(), root, postgres.Settings{}); db != nil || err != storage.ErrConfiguration {
			t.Fatal(body, db, err)
		}
	}
	write(t, filepath.Join(root, configName), `{"version":1,"driver":"postgres"}`)
	if db, err := Open(t.Context(), root, postgres.Settings{}); db != nil || err == nil {
		t.Fatal("missing URL accepted")
	}
}
