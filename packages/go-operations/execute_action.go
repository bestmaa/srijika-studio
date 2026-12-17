package operations

import (
	"context"
	"maps"
	"strings"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (p *queryPlan) act(ctx context.Context, tx storage.Transaction, action Action, row storage.Row) (storage.Row, error) {
	call := p.call
	input, err := checkedAction(call)
	if err != nil {
		return nil, err
	}
	if action == nil {
		return nil, Internal()
	}
	call.Input = input
	call.Fields = maps.Clone(call.Fields)
	updated, err := action(ctx, tx, call, row)
	if err != nil {
		return nil, err
	}
	id, ok := updated["id"].(string)
	if !ok || !strings.EqualFold(id, call.ID) {
		return nil, Internal()
	}
	return updated, ctx.Err()
}
