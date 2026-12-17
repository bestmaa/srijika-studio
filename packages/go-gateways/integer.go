package gateways

import (
	"encoding/json"
	"reflect"
)

const safe = 1<<53 - 1

func integer(v any) (int64, bool) {
	if number, ok := v.(json.Number); ok {
		return decimal(number)
	}
	value := reflect.ValueOf(v)
	switch value.Kind() {
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		n := value.Int()
		return n, n >= -safe && n <= safe
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		n := value.Uint()
		return int64(n), n <= safe
	case reflect.Float32, reflect.Float64:
		n := value.Float()
		return int64(n), n >= -safe && n <= safe && float64(int64(n)) == n
	}
	return 0, false
}
