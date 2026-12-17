package gateways

import (
	"encoding/json"
	"math/big"
	"strconv"
	"strings"
)

// Preserve exact integers without rounding a fractional token through float64.
func decimal(number json.Number) (int64, bool) {
	s := number.String()
	if len(s) > 128 || !json.Valid([]byte(s)) {
		return 0, false
	}
	if i := strings.IndexAny(s, "eE"); i >= 0 {
		exp, err := strconv.Atoi(s[i+1:])
		if err != nil || exp < -128 || exp > 128 {
			return 0, false
		}
	}
	r, ok := new(big.Rat).SetString(s)
	if !ok || !r.IsInt() || r.Num().BitLen() > 53 {
		return 0, false
	}
	return r.Num().Int64(), true
}
