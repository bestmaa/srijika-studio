package identity

import (
	"context"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

const moduleLock = "SELECT pg_advisory_xact_lock(hashtext('srijika.backend.modules'))"

func (l *Local) module(ctx context.Context, req operations.Request, action string, body storage.Row) Outcome {
	var result Outcome
	err := l.db.Transaction(ctx, func(tx storage.Transaction) error {
		if _, err := tx.Exec(moduleLock); err != nil {
			return err
		}
		user, err := current(tx, req)
		if err != nil {
			return err
		}
		result, err = l.route(tx, req, action, user, body)
		return err
	})
	if err != nil {
		return failed(err)
	}
	if action == "auth/bootstrap" && req.Method == "POST" && result.Status == 200 {
		l.clear()
	}
	return result
}
