package identity

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func taken() error { return problem(409, "Name already taken.") }
func register(tx storage.Transaction, user *User, name string, body storage.Row) (Outcome, error) {
	verifier, err := newVerifier(body)
	if err != nil {
		return Outcome{}, err
	}
	const sql = "INSERT INTO srijika_data.accounts(username,verifier,active,owner) VALUES($1,$2,1,0) " +
		"ON CONFLICT(username) DO NOTHING RETURNING id,username,owner=1 AS owner"
	rows, err := tx.Query(sql, name, verifier)
	if err != nil {
		return Outcome{}, err
	}
	if len(rows) != 1 {
		return Outcome{}, taken()
	}
	staff, err := decodeUser(rows[0])
	if err != nil {
		return Outcome{}, err
	}
	if err = record(tx, user.ID, "auth.create", staff.ID); err != nil {
		return Outcome{}, err
	}
	return data(*staff), nil
}
