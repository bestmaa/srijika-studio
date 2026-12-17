package identity

import storage "github.com/bestmaa/srijika-studio/packages/go-storage"

func recoverAccount(tx storage.Transaction, body storage.Row, actor string) (Outcome, error) {
	key, err := text(body, "recovery", 128)
	if err != nil {
		return Outcome{}, err
	}
	a, err := namedAccount(tx, body)
	if err != nil {
		return Outcome{}, err
	}
	if err := a.checkRecovery(tx, key); err != nil {
		return Outcome{}, err
	}
	if err := a.changePassword(tx, body); err != nil {
		return Outcome{}, err
	}
	replacement, err := a.issueRecovery(tx)
	if err != nil {
		return Outcome{}, err
	}
	if err := record(tx, actor, "auth.recover", a.user.ID); err != nil {
		return Outcome{}, err
	}
	return data(storage.Row{"recovery": replacement}), nil
}
