package operations

import (
	"context"
	"encoding/json"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

// Bind adapts a typed action without passing the pool or a commit handle.
func Bind[R, I any](fn func(context.Context, storage.Transaction, Call, R, I) (R, error)) Action {
	return func(ctx context.Context, tx storage.Transaction, call Call, row storage.Row) (storage.Row, error) {
		var value R
		var input I
		if !convert(row, &value) {
			return nil, Internal()
		}
		if json.Unmarshal(call.Input, &input) != nil {
			return nil, problem(400, "Invalid input.")
		}
		updated, err := fn(ctx, tx, call, value, input)
		if err != nil {
			return nil, err
		}
		var out storage.Row
		if !convert(updated, &out) {
			return nil, Internal()
		}
		return out, nil
	}
}
