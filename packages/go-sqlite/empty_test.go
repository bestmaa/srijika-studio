package sqlite

import (
	"encoding/json"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestEmptyRows(t *testing.T) {
	db := opened(t, project(t))
	check(t, db.Transaction(t.Context(), func(tx storage.Transaction) error {
		for _, stmt := range []string{
			"SELECT id,name FROM srijika_data.roles",
			"SELECT d.name AS department FROM srijika_data.memberships m JOIN srijika_data.departments d ON d.id=m.department",
		} {
			rows, err := tx.Query(stmt)
			check(t, err)
			raw, err := json.Marshal(rows)
			check(t, err)
			if string(raw) != "[]" {
				t.Fatalf("unexpected empty result %s", raw)
			}
		}
		return nil
	}))
}
