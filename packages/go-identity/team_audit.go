package identity

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func auditList(tx storage.Transaction, body storage.Row, user *User) (Outcome, error) {
	if err := strict(user); err != nil {
		return Outcome{}, err
	}
	args := make([]any, 4)
	for i, key := range []string{"actor", "event", "subject", "correlation"} {
		if _, ok := body[key]; ok {
			value, err := text(body, key, 128)
			if err != nil {
				return Outcome{}, err
			}
			args[i] = value
		}
	}
	const sql = "SELECT actor,event,subject,created,correlation FROM srijika_data.activity " +
		"WHERE ($1::text IS NULL OR actor=$1) AND ($2::text IS NULL OR event=$2) " +
		"AND ($3::text IS NULL OR subject=$3) AND ($4::text IS NULL OR correlation=$4) " +
		"ORDER BY created DESC,id LIMIT 1000"
	rows, err := tx.Query(sql, args...)
	if err != nil {
		return Outcome{}, err
	}
	return data(rows), nil
}
