package identity

import (
	"context"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

// Access reads current grants on every request, including long-lived sessions.
func (l *Local) Access(ctx context.Context, req operations.Request) (*Access, error) {
	if err := l.prepareSession(&req); err != nil || token(req) == "" {
		return nil, err
	}
	var access *Access
	err := l.db.Transaction(ctx, func(tx storage.Transaction) error {
		user, err := current(tx, req)
		if err != nil || user == nil {
			return err
		}
		access = &Access{User: *user}
		if !user.Owner {
			return access.load(tx)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return access, nil
}
