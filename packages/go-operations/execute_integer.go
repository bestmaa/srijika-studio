package operations

import (
	"encoding/json"
	"math"
)

func integerValue(value any) (int32, bool) {
	switch n := value.(type) {
	case int32:
		return n, true
	case int:
		return int32(n), n >= math.MinInt32 && n <= math.MaxInt32
	case int64:
		return int32(n), n >= math.MinInt32 && n <= math.MaxInt32
	case json.Number:
		f, err := n.Float64()
		if err == nil {
			return integerValue(f)
		}
	case float64:
		if n >= math.MinInt32 && n <= math.MaxInt32 && n == math.Trunc(n) {
			return int32(n), true
		}
	}
	return 0, false
}
