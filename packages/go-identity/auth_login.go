package identity

import (
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (l *Local) signIn(tx storage.Transaction, req operations.Request, body storage.Row) (Outcome, error) {
	a, err := namedAccount(tx, body)
	if err != nil {
		return Outcome{}, err
	}
	subject, verifier := loginDetails(a)
	if err := throttle(tx, subject); err != nil {
		return Outcome{}, err
	}
	password, err := text(body, "password", 256)
	if err != nil {
		return Outcome{}, err
	}
	if matches(password, verifier) && a != nil && a.active {
		return l.issueSession(tx, req, a.user)
	}
	if err := record(tx, "anonymous", "auth.denied", subject); err != nil {
		return Outcome{}, err
	}
	return reject(401, "Invalid login."), nil
}
