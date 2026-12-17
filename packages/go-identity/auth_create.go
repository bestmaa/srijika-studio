package identity

import storage "github.com/bestmaa/srijika-studio/packages/go-storage"

func createOwner(tx storage.Transaction, body storage.Row) (*account, error) {
	name, err := username(body)
	if err != nil {
		return nil, err
	}
	verifier, err := newVerifier(body)
	if err != nil {
		return nil, err
	}
	const sql = "INSERT INTO srijika_data.accounts(username,verifier,active,owner) " +
		"SELECT $1,$2,1,1 WHERE NOT EXISTS (SELECT 1 FROM srijika_data.accounts) " +
		"RETURNING id,username,owner=1 AS owner"
	rows, err := tx.Query(sql, name, verifier)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, configured()
	}
	user, err := decodeUser(rows[0])
	if err != nil {
		return nil, err
	}
	return &account{*user, true, verifier}, nil
}
