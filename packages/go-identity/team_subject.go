package identity

import "github.com/bestmaa/srijika-studio/packages/go-storage"

func matrixSubject(tx storage.Transaction, body storage.Row, user *User) (string, error) {
	if err := signed(user); err != nil {
		return "", err
	}
	if name, _ := body["username"].(string); name == "" {
		return user.ID, nil
	}
	if err := owner(user); err != nil {
		return "", err
	}
	name, err := text(body, "username", 128)
	if err != nil {
		return "", err
	}
	const sql = "SELECT id FROM srijika_data.accounts WHERE username=$1"
	return teamID(tx, sql, name, 404)
}
