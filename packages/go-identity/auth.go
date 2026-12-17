package identity

import (
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (l *Local) auth(tx storage.Transaction, req operations.Request, action string, user *User, body storage.Row) (Outcome, error) {
	switch req.Method + " " + action {
	case "GET status":
		return l.status(tx)
	case "POST bootstrap":
		return l.bootstrap(tx, body, auditActor(user))
	case "POST recover":
		return recoverAccount(tx, body, auditActor(user))
	case "POST sign-in":
		return l.signIn(tx, req, body)
	case "POST sign-out":
		return l.signOut(tx, req, user)
	case "GET me":
		return me(user)
	case "POST reset", "POST active", "POST owner":
		return manage(tx, body, user, action)
	case "GET list":
		return accounts(tx, user)
	case "POST create":
		return createStaff(tx, user, body)
	}
	return Outcome{}, problem(404, "Unknown route.")
}
