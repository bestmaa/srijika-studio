package identity

import (
	"encoding/json"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func replaceRoles(tx storage.Transaction, account, department storage.UUID, roles []string) error {
	names, err := json.Marshal(roles)
	if err != nil {
		return internal()
	}
	const remove = "DELETE FROM srijika_data.memberships WHERE account=$1 AND department=$2"
	if _, err := tx.Exec(remove, account, department); err != nil {
		return err
	}
	const add = "INSERT INTO srijika_data.memberships(account,department,role) SELECT $1,$2,id FROM srijika_data.roles " +
		"WHERE name IN (SELECT value FROM jsonb_array_elements_text($3::jsonb))"
	count, err := tx.Exec(add, account, department, json.RawMessage(names))
	if err != nil {
		return err
	}
	if count != int64(len(roles)) {
		return problem(400, "Unknown role.")
	}
	return nil
}
