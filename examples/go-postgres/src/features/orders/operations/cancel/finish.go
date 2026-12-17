package cancel

import (
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"srijika.local/service/model"
)

func finish(tx storage.Transaction, id storage.UUID, cents int32, row model.Row_orders) (model.Row_orders, error) {
	sql := "UPDATE srijika_data.orders SET status='cancelled', shipping_cents=$1, cancel_count=COALESCE(cancel_count,0)+1 WHERE id=$2 RETURNING cancel_count"
	rows, err := tx.Query(sql, cents, id)
	if err != nil {
		return row, err
	}
	if len(rows) != 1 {
		return row, operations.Internal()
	}
	count, ok := rows[0]["cancel_count"].(int32)
	if !ok {
		return row, operations.Internal()
	}
	status := "cancelled"
	row.F_status, row.F_shipping_cents, row.F_cancel_count = &status, &cents, &count
	return row, nil
}
