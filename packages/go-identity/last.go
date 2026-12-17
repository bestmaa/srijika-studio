package identity

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func bit(b bool) int32 {
	if b {
		return 1
	}
	return 0
}
func keepOwner(tx storage.Transaction, id string) error {
	const sql = "SELECT id FROM srijika_data.accounts WHERE active=1 AND owner=1 AND id<>$1 LIMIT 1 FOR UPDATE"
	rows, err := tx.Query(sql, storage.UUID(id))
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		return problem(409, "Keep an active owner.")
	}
	return nil
}
func (a *account) change(tx storage.Transaction, key string, body storage.Row) error {
	if key == "reset" {
		return a.changePassword(tx, body)
	}
	return a.changeFlag(tx, key, body)
}
