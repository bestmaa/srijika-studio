package identity

import (
	"strconv"
	"time"

	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

const sessionAge = 8 * 3600

func (l *Local) issueSession(tx storage.Transaction, req operations.Request, user User) (Outcome, error) {
	if err := removeSession(tx, req); err != nil {
		return Outcome{}, err
	}
	value := random(32)
	expires := strconv.FormatInt(time.Now().UnixMilli()+sessionAge*1000, 10)
	const sql = "INSERT INTO srijika_data.sessions(account,digest,expires) VALUES($1,$2,$3)"
	if _, err := tx.Exec(sql, storage.UUID(user.ID), digest(value), expires); err != nil {
		return Outcome{}, err
	}
	if err := record(tx, user.ID, "auth.sign-in", user.ID); err != nil {
		return Outcome{}, err
	}
	out := data(user)
	out.Cookie = cookie(value, sessionAge, l.localHTTP)
	return out, nil
}
