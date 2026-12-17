package gateways

import (
	"encoding/json"
	"math"

	"testing"
)

func TestNumbers(t *testing.T) {
	for _, v := range []any{int32(-1), int64(-safe), uint64(safe), float64(4), json.Number("1.2e2")} {
		if _, ok := integer(v); !ok {
			t.Error(v)
		}
	}
	for _, v := range []any{1.2, uint64(1 << 63), int64(-safe - 1), math.NaN(), math.Inf(1), json.Number("1e99999")} {
		if _, ok := integer(v); ok {
			t.Error(v)
		}
	}
}
