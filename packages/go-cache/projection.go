package cache

func project(row Row, fields []string) Row {
	if row == nil {
		return nil
	}
	out := make(Row)
	for _, name := range fields {
		if value, ok := row[name]; ok {
			out[name] = value
		}
	}
	return out
}

// Never share mutable values or lose scalar types to a JSON round trip.
func shareable(row Row) bool {
	if len(row) == 0 {
		return false
	}
	for _, value := range row {
		switch value.(type) {
		case nil, string, bool, int, int8, int16, int32, int64, uint, uint8, uint16, uint32, uint64, float32, float64:
		default:
			return false
		}
	}
	return true
}
