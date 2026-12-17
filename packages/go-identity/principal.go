package identity

import (
	"context"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (l *Local) Principal(ctx context.Context, req operations.Request) (*User, error) {
	if err := l.prepareSession(&req); err != nil {
		return nil, err
	}
	if token(req) == "" {
		return nil, nil
	}
	var user *User
	err := l.db.Transaction(ctx, func(tx storage.Transaction) error {
		var err error
		user, err = current(tx, req)
		return err
	})
	return user, err
}
