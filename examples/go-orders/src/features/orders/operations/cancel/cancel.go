package cancel

import (
	"context"

	"srijika.local/service/model"
)

func Cancel(
	ctx context.Context,
	_ model.Call,
	row model.Row_orders,
	input model.Action_orders_cancel,
) (model.Row_orders, error) {
	if err := ctx.Err(); err != nil {
		return row, err
	}
	note := "Cancelled by staff"
	row.F_note = input.F_reason
	row.F_internal_note = &note
	return row, nil
}
