package identity

import (
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (l *Local) auth(tx storage.Transaction, req operations.Request, action string, user *User, body storage.Row) (Outcome, error) {
	actor := "setup"
	if user != nil {
		actor = user.ID
	}
	switch req.Method + " " + action {
	case "GET status":
		return l.status(tx)
	case "POST bootstrap":
		return l.bootstrap(tx, body, actor)
	case "POST recover":
		return recoverAccount(tx, body, actor)
	case "POST sign-in":
		return l.signIn(tx, req, body)
	case "POST sign-out":
		return l.signOut(tx, req, user)
	case "GET me":
		return me(user)
	case "POST reset":
		return reset(tx, body, user)
	}
	return Outcome{}, problem(404, "Unknown route.")
}
