package identity

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func accounts(tx storage.Transaction, user *User) (Outcome, error) {
	if err := owner(user); err != nil {
		return Outcome{}, err
	}
	rows, err := tx.Query("SELECT id,username,owner=1 AS owner,active=1 AS active FROM srijika_data.accounts ORDER BY username")
	if err != nil {
		return Outcome{}, err
	}
	return data(rows), nil
}
