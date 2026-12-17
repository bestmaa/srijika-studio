package identity

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func (l *Local) saveRole(tx storage.Transaction, body storage.Row, user *User) (Outcome, error) {
	if err := owner(user); err != nil {
		return Outcome{}, err
	}
	name, err := text(body, "name", 128)
	if err != nil {
		return Outcome{}, err
	}
	grants, err := l.grantCodes(body["permissions"])
	if err != nil {
		return Outcome{}, err
	}
	const sql = "INSERT INTO srijika_data.roles(name) VALUES($1) ON CONFLICT(name) DO UPDATE SET name=EXCLUDED.name RETURNING id"
	id, err := teamID(tx, sql, name, 409)
	if err != nil {
		return Outcome{}, err
	}
	if err := replaceGrants(tx, storage.UUID(id), grants); err != nil {
		return Outcome{}, err
	}
	return saved(tx, user.ID, "roles.role", id, name)
}
