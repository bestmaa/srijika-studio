package identity

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func createStaff(tx storage.Transaction, user *User, body storage.Row) (Outcome, error) {
	if err := strict(user); err != nil {
		return Outcome{}, err
	}
	name, err := username(body)
	if err != nil {
		return Outcome{}, err
	}
	found, err := findAccount(tx, name)
	if err != nil {
		return Outcome{}, err
	}
	if found != nil {
		return Outcome{}, taken()
	}
	return register(tx, user, name, body)
}
