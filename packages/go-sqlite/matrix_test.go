package sqlite

import (
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func TestMembershipProjections(t *testing.T) {
	db := opened(t, project(t))
	check(t, db.Transaction(t.Context(), func(tx storage.Transaction) error {
		for _, sql := range []string{
			"INSERT INTO srijika_data.accounts VALUES($1,1,1)",
			"INSERT INTO srijika_data.departments VALUES($1,'global')",
			"INSERT INTO srijika_data.roles VALUES($1,'reader')",
			"INSERT INTO srijika_data.memberships VALUES($1,$1,$1)",
			"INSERT INTO srijika_data.permissions VALUES($1,'admin.access')",
		} {
			_, err := tx.Exec(sql, storage.UUID(firstID))
			check(t, err)
		}
		matrix(t, tx)
		return nil
	}))
}
