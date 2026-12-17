package operations

import (
	"context"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func execute(ctx context.Context, tx storage.Transaction, call Call, scope Scope, action Action) (any, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	plan, err := buildPlan(call, scope)
	if err != nil {
		return nil, err
	}
	if call.Operation == "list" {
		return plan.list(tx)
	}
	row, err := plan.record(ctx, tx, action)
	if err != nil {
		return nil, err
	}
	if call.Operation == "delete" {
		return nil, nil
	}
	return storage.Row{"data": project(row, call.Fields, scope)}, nil
}
