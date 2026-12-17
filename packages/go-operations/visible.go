package operations

import (
	"context"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (s *Service) visible(ctx context.Context, call Call, scope Scope) (bool, error) {
	p, err := buildPlan(call, scope)
	if err != nil {
		return false, err
	}
	visible := false
	err = s.db.Transaction(ctx, func(tx storage.Transaction) error {
		rows, err := tx.Query("SELECT 1 AS visible FROM "+p.table+p.condition+" LIMIT 1", p.args...)
		visible = len(rows) > 0
		return err
	})
	return visible, err
}
