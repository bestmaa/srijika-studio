package identity

import storage "github.com/bestmaa/srijika-studio/packages/go-storage"

func (l *Local) bootstrap(tx storage.Transaction, body storage.Row, actor string) (Outcome, error) {
	if err := l.verifySetup(tx, body); err != nil {
		return Outcome{}, err
	}
	a, err := createOwner(tx, body)
	if err != nil {
		return Outcome{}, err
	}
	const sql = "INSERT INTO srijika_data.departments(name) VALUES('global') ON CONFLICT(name) DO NOTHING"
	if _, err := tx.Exec(sql); err != nil {
		return Outcome{}, err
	}
	key, err := a.issueRecovery(tx)
	if err != nil {
		return Outcome{}, err
	}
	if err := record(tx, actor, "auth.bootstrap", a.user.ID); err != nil {
		return Outcome{}, err
	}
	return data(struct {
		User
		Recovery string `json:"recovery"`
	}{a.user, key}), nil
}
