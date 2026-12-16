package main

import "math"

func normalize(f field, value any) (any, bool) {
	if value == nil {
		return nil, !f.Required
	}
	switch v := value.(type) {
	case bool:
		return v, f.Type == "boolean"
	case float64:
		if f.Type == "integer" && math.Trunc(v) == v && v >= math.MinInt32 && v <= math.MaxInt32 {
			return int32(v), true
		}
	case string:
		switch f.Type {
		case "text":
			return v, true
		case "uuid":
			return identifier(v)
		case "timestamp":
			return timestamp(v)
		}
	}
	return nil, false
}
