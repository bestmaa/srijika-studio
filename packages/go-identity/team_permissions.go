package identity

import (
	"encoding/json"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func replaceGrants(tx storage.Transaction, role storage.UUID, grants json.RawMessage) error {
	const remove = "DELETE FROM srijika_data.permissions WHERE role=$1"
	if _, err := tx.Exec(remove, role); err != nil {
		return err
	}
	const add = "INSERT INTO srijika_data.permissions(role,code) SELECT $1,value FROM jsonb_array_elements_text($2::jsonb)"
	_, err := tx.Exec(add, role, grants)
	return err
}
