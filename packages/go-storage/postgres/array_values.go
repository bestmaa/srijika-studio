package postgres

import (
	"time"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

func arrayValues[T ~[]byte](types *pgtype.Map, field pgconn.FieldDescription, element uint32, items pgtype.Array[T]) (any, error) {
	field.DataTypeOID = element
	dims := make([]storage.Dimension, len(items.Dims))
	for i, dim := range items.Dims {
		dims[i] = storage.Dimension(dim)
	}
	values := make([]any, len(items.Elements))
	for i, raw := range items.Elements {
		value, err := decodeScalar(types, field, raw, time.RFC3339Nano)
		if err != nil {
			return nil, err
		}
		values[i] = value
	}
	return storage.Array{Elements: values, Dimensions: dims}, nil
}
