package identity

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func (l *Local) roleDirectory(tx storage.Transaction, user *User) (Outcome, error) {
	if err := owner(user); err != nil {
		return Outcome{}, err
	}
	result, err := l.catalog()
	if err != nil {
		return Outcome{}, err
	}
	for _, q := range []struct{ key, sql string }{
		{"departments", "SELECT id,name FROM srijika_data.departments"},
		{"roles", "SELECT id,name FROM srijika_data.roles"},
		{"memberships", "SELECT id,account,role,department FROM srijika_data.memberships"},
		{"grants", "SELECT id,role,code FROM srijika_data.permissions"},
	} {
		rows, err := tx.Query(q.sql)
		if err != nil {
			return Outcome{}, err
		}
		result[q.key] = rows
	}
	return data(result), nil
}
