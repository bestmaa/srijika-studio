package identity

import (
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (l *Local) team(tx storage.Transaction, req operations.Request, module, action string, user *User, body storage.Row) (Outcome, error) {
	switch req.Method + " " + module + "/" + action {
	case "GET audit/list":
		return auditList(tx, body, user)
	case "GET roles/matrix":
		return roleMatrix(tx, body, user)
	case "GET roles/list":
		return l.roleDirectory(tx, user)
	case "POST roles/assign":
		return assignRoles(tx, body, user)
	case "POST roles/department":
		return addDepartment(tx, body, user)
	case "POST roles/role":
		return l.saveRole(tx, body, user)
	}
	return Outcome{}, problem(404, "Unknown route.")
}
