package sqlite

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestLiterals(t *testing.T) {
	db := opened(t, project(t))
	check(t, db.Transaction(t.Context(), func(tx storage.Transaction) error {
		const literal = `SELECT '$2 "srijika_data"."items" '' FOR UPDATE; :user -- ' AS note,$1::text AS id`
		row := one(t, tx, literal, "value")
		if row["note"] != `$2 "srijika_data"."items" ' FOR UPDATE; :user -- ` || row["id"] != "value" {
			t.Fatal(row)
		}
		return nil
	}))
}
