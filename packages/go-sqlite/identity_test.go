package sqlite

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestIdentity(t *testing.T) {
	db := opened(t, project(t))
	check(t, db.Transaction(t.Context(), func(tx storage.Transaction) error {
		_, err := tx.Exec(moduleLock)
		check(t, err)
		const setup = "INSERT INTO srijika_data.accounts(owner,active) VALUES(1,0) RETURNING owner=1 AS owner,active=1 AS active"
		row := one(t, tx, setup)
		if row["owner"] != true || row["active"] != false {
			t.Fatal(row)
		}
		const login = "SELECT a.owner=1 AS owner,a.active=1 AS active FROM srijika_data.accounts a WHERE ($1::text IS NULL OR a.owner=$1) FOR UPDATE"
		if one(t, tx, login, nil)["owner"] != true {
			t.Fatal("owner missing")
		}
		return grants(t, tx)
	}))
}
