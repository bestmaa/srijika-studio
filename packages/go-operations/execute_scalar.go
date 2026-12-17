package operations

func parameter(fields map[string]Field, key string, value any) (any, error) {
	field, ok := fields[key]
	if !ok {
		return nil, problem(400, "Unknown field.")
	}
	if value == nil && !field.Required && !field.Primary {
		return nil, nil
	}
	switch field.Type {
	case "integer":
		if n, ok := integerValue(value); ok {
			return n, nil
		}
	case "boolean":
		if v, ok := value.(bool); ok {
			return v, nil
		}
	case "text", "uuid", "timestamp":
		if v, ok := stringValue(field.Type, value); ok {
			return v, nil
		}
	}
	return nil, problem(400, "Invalid value for "+key+".")
}
