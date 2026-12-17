package identity

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func roleMatrix(tx storage.Transaction, body storage.Row, user *User) (Outcome, error) {
	account, err := matrixSubject(tx, body, user)
	if err != nil {
		return Outcome{}, err
	}
	const sql = "SELECT d.name AS department,r.name AS role,p.code AS permission " +
		"FROM srijika_data.memberships m JOIN srijika_data.departments d ON m.department=d.id " +
		"JOIN srijika_data.roles r ON m.role=r.id JOIN srijika_data.permissions p ON p.role=r.id " +
		"JOIN srijika_data.accounts a ON a.id=m.account " +
		"WHERE a.id=$1 AND a.active=1 ORDER BY d.name,r.name,p.code"
	rows, err := tx.Query(sql, storage.UUID(account))
	if err != nil {
		return Outcome{}, err
	}
	return data(rows), nil
}
