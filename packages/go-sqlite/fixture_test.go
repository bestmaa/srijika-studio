package sqlite

import (
	"database/sql"
	"os"
	"path/filepath"
	"testing"
)

const migrationDir = "migrations/srijika/000001"
const localDir = ".srijika/local-db"
const configName = "srijika.database.json"

func project(t *testing.T) string {

	if !enabled {
		t.Skip("SQLite requires CGO_ENABLED=1")
	}
	root := filepath.Join(t.TempDir(), "local #")
	files := map[string]string{configName: `{"version":1,"driver":"sqlite"}`, migrationDir + "/schema.json": model,
		migrationDir + "/up.sql": "-- reviewed\n", migrationDir + "/sqlite.sql": ddl}
	for path, body := range files {
		write(t, filepath.Join(root, path), body)
	}
	dir := filepath.Join(root, localDir)
	check(t, os.MkdirAll(dir, 0700))
	db, err := sql.Open("sqlite3", fixtureDSN(dir))
	check(t, err)
	defer db.Close()
	seed(t, db)
	return root
}
