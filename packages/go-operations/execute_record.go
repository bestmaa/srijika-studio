package operations

import (
	"context"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (p *queryPlan) record(ctx context.Context, tx storage.Transaction, action Action) (storage.Row, error) {
	if p.call.Operation == "create" {
		return p.write(tx)
	}
	row, err := p.load(tx)
	if err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	switch p.call.Operation {
	case "read":
		return row, nil
	case "delete":
		_, err := tx.Exec("DELETE FROM "+p.table+p.condition, p.args...)
		return nil, err
	case "update":
		return p.write(tx)
	default:
		return p.act(ctx, tx, action, row)
	}
}
