package identity

import (
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"strings"
)

func (l *Local) route(tx storage.Transaction, req operations.Request, path string, user *User, body storage.Row) (Outcome, error) {
	module, action, ok := strings.Cut(path, "/")
	if !ok {
		return Outcome{}, problem(404, "Unknown route.")
	}
	if module == "auth" {
		return l.auth(tx, req, action, user, body)
	}
	if req.Method == "GET" {
		var err error
		body, err = filters(req.Path)
		if err != nil {
			return Outcome{}, err
		}
	}
	return l.team(tx, req, module, action, user, body)
}
