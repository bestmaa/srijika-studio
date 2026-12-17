package identity

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func assignmentTarget(tx storage.Transaction, body storage.Row) (string, string, error) {
	name, err := text(body, "username", 128)
	if err != nil {
		return "", "", err
	}
	group, err := text(body, "department", 128)
	if err != nil {
		return "", "", err
	}
	const sql = "SELECT a.id AS account,d.id AS department FROM srijika_data.accounts a CROSS JOIN srijika_data.departments d " +
		"WHERE a.username=$1 AND a.active=1 AND d.name=$2"
	rows, err := tx.Query(sql, name, group)
	if err != nil {
		return "", "", err
	}
	if len(rows) == 0 {
		return "", "", invalidTeamInput()
	}
	account, _ := rows[0]["account"].(string)
	department, _ := rows[0]["department"].(string)
	if len(rows) != 1 || account == "" || department == "" {
		return "", "", internal()
	}
	return account, department, nil
}
