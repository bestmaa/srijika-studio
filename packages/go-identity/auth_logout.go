package identity

import (
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func removeSession(tx storage.Transaction, req operations.Request) error {
	value := token(req)
	if value == "" {
		return nil
	}
	_, err := tx.Exec("DELETE FROM srijika_data.sessions WHERE digest=$1", digest(value))
	return err
}

func (l *Local) signOut(tx storage.Transaction, req operations.Request, user *User) (Outcome, error) {
	if err := signed(user); err != nil {
		return Outcome{}, err
	}
	if err := removeSession(tx, req); err != nil {
		return Outcome{}, err
	}
	if err := record(tx, user.ID, "auth.sign-out", user.ID); err != nil {
		return Outcome{}, err
	}
	out := data(nil)
	out.Cookie = cookie("", 0, l.localHTTP)
	return out, nil
}
