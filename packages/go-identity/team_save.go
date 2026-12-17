package identity

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func teamID(tx storage.Transaction, sql, name string, missing int) (string, error) {
	rows, err := tx.Query(sql, name)
	if err != nil {
		return "", err
	}
	if len(rows) == 0 {
		return "", problem(missing, "Invalid request.")
	}
	id, _ := rows[0]["id"].(string)
	if len(rows) != 1 || id == "" {
		return "", internal()
	}
	return id, nil
}

func saved(tx storage.Transaction, actor, event, id, name string) (Outcome, error) {
	if err := record(tx, actor, event, id); err != nil {
		return Outcome{}, err
	}
	return data(storage.Row{"id": id, "name": name}), nil
}
