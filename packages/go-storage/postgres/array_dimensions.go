package postgres

import (
	"math"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"github.com/jackc/pgx/v5/pgtype"
)

func shape(dims []storage.Dimension, size int) ([]pgtype.ArrayDimension, error) {
	if len(dims) > 6 || size > math.MaxInt32 {
		return nil, storage.ErrInvalid
	}
	if len(dims) == 0 && size > 0 {
		dims = []storage.Dimension{{Length: int32(size), LowerBound: 1}}
	}
	out := make([]pgtype.ArrayDimension, len(dims))
	for i, d := range dims {
		n := int(d.Length)
		if n <= 0 || size == 0 || size%n != 0 || int64(d.Length)+int64(d.LowerBound)-1 > math.MaxInt32 {
			return nil, storage.ErrInvalid
		}
		size /= n
		out[i] = pgtype.ArrayDimension(d)
	}
	if size > 1 {
		return nil, storage.ErrInvalid
	}
	return out, nil
}
