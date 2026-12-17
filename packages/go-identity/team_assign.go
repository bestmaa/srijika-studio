package identity

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func assignRoles(tx storage.Transaction, body storage.Row, user *User) (Outcome, error) {
	if err := owner(user); err != nil {
		return Outcome{}, err
	}
	account, department, err := assignmentTarget(tx, body)
	if err != nil {
		return Outcome{}, err
	}
	roles, err := distinctNames(body["roles"], 40)
	if err != nil {
		return Outcome{}, err
	}
	if err := replaceRoles(tx, storage.UUID(account), storage.UUID(department), roles); err != nil {
		return Outcome{}, err
	}
	if err := record(tx, user.ID, "roles.assign", account); err != nil {
		return Outcome{}, err
	}
	return data(storage.Row{"roles": roles}), nil
}
