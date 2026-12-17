package operations

import (
	"context"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (s *Service) transact(ctx context.Context, r endpoint, call Call, scope Scope) Reply {
	if err := ctx.Err(); err != nil {
		return reject(err)
	}
	var result any
	err := s.db.Transaction(ctx, func(tx storage.Transaction) error {
		var failure error
		result, failure = execute(ctx, tx, call.clone(), scope, s.hooks.Actions[r.Action])
		if failure != nil {
			return failure
		}
		return ctx.Err()
	})
	if err != nil {
		return reject(err)
	}
	return Reply{r.Success, result}
}
