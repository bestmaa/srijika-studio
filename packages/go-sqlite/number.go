package sqlite

import (
	"math"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func number(kind string, n int64) (any, error) {
	if kind == "boolean" && (n == 0 || n == 1) {
		return n == 1, nil
	}
	if (kind == "" || kind == "integer") && n >= math.MinInt32 && n <= math.MaxInt32 {
		return int32(n), nil
	}
	return nil, storage.ErrDatabase
}
