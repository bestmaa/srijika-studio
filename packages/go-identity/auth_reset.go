package identity

import storage "github.com/bestmaa/srijika-studio/packages/go-storage"

func manage(tx storage.Transaction, body storage.Row, user *User, key string) (Outcome, error) {
	if err := owner(user); err != nil {
		return Outcome{}, err
	}
	name, err := text(body, "username", 128)
	if err != nil {
		return Outcome{}, err
	}
	a, err := findAccount(tx, name)
	if err != nil {
		return Outcome{}, err
	}
	if a == nil {
		return Outcome{}, problem(404, "Unknown account.")
	}
	if err := a.change(tx, key, body); err != nil {
		return Outcome{}, err
	}
	if err := record(tx, user.ID, "auth."+key, a.user.ID); err != nil {
		return Outcome{}, err
	}
	return data(struct {
		User
		Active bool `json:"active"`
	}{a.user, a.active}), nil
}
