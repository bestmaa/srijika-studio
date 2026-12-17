package sqlite

import (
	"encoding/json"
	"testing"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func grants(t *testing.T, tx storage.Transaction) error {
	const add = "INSERT INTO srijika_data.permissions(role,code) SELECT $1,value FROM jsonb_array_elements_text($2::jsonb)"
	n, err := tx.Exec(add, storage.UUID(firstID), json.RawMessage(`["read","write"]`))
	if err != nil || n != 2 {
		t.Fatal(n, err)
	}
	row := one(t, tx, "SELECT gen_random_uuid()::text AS correlation")
	if !uuidText.MatchString(row["correlation"].(string)) {
		t.Fatal(row)
	}
	return nil
}
