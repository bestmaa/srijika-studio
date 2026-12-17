package sqlite

import (
	"database/sql"
	"testing"
)

func seed(t *testing.T, db *sql.DB) {
	_, err := db.Exec(ddl)
	check(t, err)
	digest := checksum([]byte(checksum([]byte(model), []byte("-- reviewed\n"))), []byte(ddl))
	_, err = db.Exec("INSERT INTO srijika_migrations VALUES('000001',?)", digest)
	check(t, err)
}
