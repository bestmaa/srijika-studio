package identity

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func addDepartment(tx storage.Transaction, body storage.Row, user *User) (Outcome, error) {
	if err := owner(user); err != nil {
		return Outcome{}, err
	}
	name, err := text(body, "name", 128)
	if err != nil {
		return Outcome{}, err
	}
	const sql = "INSERT INTO srijika_data.departments(name) VALUES($1) ON CONFLICT(name) DO NOTHING RETURNING id"
	id, err := teamID(tx, sql, name, 409)
	if err != nil {
		return Outcome{}, err
	}
	return saved(tx, user.ID, "roles.department", id, name)
}
