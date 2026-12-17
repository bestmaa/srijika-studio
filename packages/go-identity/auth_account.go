package identity

import storage "github.com/bestmaa/srijika-studio/packages/go-storage"

type account struct {
	user     User
	active   bool
	verifier string
}

func findAccount(tx storage.Transaction, name string) (*account, error) {
	const sql = "SELECT id,username,owner=1 AS owner,active=1 AS active,verifier " +
		"FROM srijika_data.accounts WHERE username=$1 FOR UPDATE"
	rows, err := tx.Query(sql, name)
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	if len(rows) != 1 {
		return nil, internal()
	}
	user, err := decodeUser(rows[0])
	if err != nil {
		return nil, err
	}
	active, ok := rows[0]["active"].(bool)
	verifier, valid := rows[0]["verifier"].(string)
	if !ok || !valid {
		return nil, internal()
	}
	return &account{*user, active, verifier}, nil
}
