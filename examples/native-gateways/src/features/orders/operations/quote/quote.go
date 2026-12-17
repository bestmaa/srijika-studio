package quote

import (
	"context"
	"github.com/bestmaa/srijika-studio/packages/go-gateways"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"math"
	"srijika.local/service/model"
)

func Quote(ctx context.Context, tx storage.Transaction, _ operations.Call, row model.Row_orders, input model.Action_orders_quote, worker gateways.Bound) (model.Row_orders, error) {
	id := storage.UUID(row.F_id)
	if _, err := tx.Exec("UPDATE srijika_data.orders SET shipping_cents=NULL WHERE id=$1", id); err != nil {
		return row, err
	}
	data, err := worker.Call(ctx, "shipping", map[string]any{"grams": input.F_grams})
	if err != nil {
		return row, err
	}
	value, ok := data["cents"].(int64)
	if !ok || value < 0 || value > math.MaxInt32 {
		return row, operations.GatewayFailure(502)
	}
	cents := int32(value)
	row.F_shipping_cents = &cents
	_, err = tx.Exec("UPDATE srijika_data.orders SET shipping_cents=$1 WHERE id=$2", cents, id)
	return row, err
}
