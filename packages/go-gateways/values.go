package gateways

import "unicode/utf8"

func (s shape) validate(data map[string]any) (map[string]any, bool) {
	if data == nil || len(data) != len(s) {
		return nil, false
	}
	result := make(map[string]any, len(s))
	for name, kind := range s {
		v := data[name]
		var ok bool
		switch kind {
		case "text":
			text, isText := v.(string)
			ok = isText && len(text) <= 16384 && utf8.ValidString(text)
		case "integer":
			v, ok = integer(v)
		case "boolean":
			_, ok = v.(bool)
		}
		if !ok {
			return nil, false
		}
		result[name] = v
	}
	return result, true
}
