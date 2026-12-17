package identity

import (
	"strconv"
	"time"

	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func current(tx storage.Transaction, req operations.Request) (*User, error) {
	value := token(req)
	if value == "" {
		return nil, nil
	}
	const sql = "SELECT a.id,a.username,a.owner=1 AS owner,s.expires FROM srijika_data.sessions s " +
		"JOIN srijika_data.accounts a ON a.id=s.account WHERE s.digest=$1 AND a.active=1"
	rows, err := tx.Query(sql, digest(value))
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	if len(rows) != 1 {
		return nil, internal()
	}
	raw, _ := rows[0]["expires"].(string)
	expires, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || expires <= time.Now().UnixMilli() {
		return nil, nil
	}
	return decodeUser(rows[0])
}
