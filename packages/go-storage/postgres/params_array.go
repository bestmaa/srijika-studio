package postgres

import (
	"reflect"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgtype"
)

func bindArray(a storage.Array) (any, error) {
	dims, err := shape(a.Dimensions, len(a.Elements))
	if err != nil {
		return nil, err
	}
	out := pgtype.Array[any]{Elements: make([]any, len(a.Elements)), Dims: dims, Valid: true}
	var kind reflect.Type
	for i, item := range a.Elements {
		if item == nil {
			continue
		}
		if kind != nil && kind != reflect.TypeOf(item) {
			return nil, storage.ErrInvalid
		}
		kind = reflect.TypeOf(item)
		out.Elements[i], err = scalarParam(item)
		if err != nil {
			return nil, err
		}
	}
	return out, nil
}
