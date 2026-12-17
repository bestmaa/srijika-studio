package identity

import storage "github.com/bestmaa/srijika-studio/packages/go-storage"

func (a *account) checkRecovery(tx storage.Transaction, key string) error {
	denied := problem(403, "Invalid recovery details.")
	if a == nil || !a.active || !a.user.Owner {
		return denied
	}
	const sql = "SELECT digest FROM srijika_data.recoverykeys WHERE account=$1 FOR UPDATE"
	rows, err := tx.Query(sql, storage.UUID(a.user.ID))
	if err != nil {
		return err
	}
	if len(rows) != 1 {
		return denied
	}
	stored, _ := rows[0]["digest"].(string)
	if !same(stored, digest(key+":"+a.verifier)) {
		return denied
	}
	return nil
}

func revoke(tx storage.Transaction, id string) error {
	_, err := tx.Exec("DELETE FROM srijika_data.sessions WHERE account=$1", storage.UUID(id))
	return err
}
