package cancel

import (
	"context"
	"example.org/orders-pg/src/shared/shipping"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"srijika.local/service/model"
)

func Cancel(ctx context.Context, tx storage.Transaction, call operations.Call, row model.Row_orders, input model.Action_orders_cancel) (model.Row_orders, error) {
	if row.F_status != nil && *row.F_status == "cancelled" {
		return row, ctx.Err()
	}
	id := storage.UUID(row.F_id)
	if _, err := tx.Exec("UPDATE srijika_data.orders SET status='cancelling' WHERE id=$1", id); err != nil {
		return row, err
	}
	cents, err := shipping.Quote(input.F_grams)
	if err != nil {
		return row, err
	}
	if err = ctx.Err(); err != nil {
		return row, err
	}
	return finish(tx, id, cents, row)
}
