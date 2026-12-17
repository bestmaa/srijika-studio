package gateways

import "encoding/json"

func object(d *json.Decoder, depth int) (any, bool) {
	result := make(map[string]any)
	for d.More() {
		key, err := d.Token()
		name, ok := key.(string)
		if _, dup := result[name]; dup || err != nil || !ok {
			return nil, false
		}
		value, ok := read(d, depth+1)
		if !ok {
			return nil, false
		}
		result[name] = value
	}
	end, err := d.Token()
	return result, err == nil && end == json.Delim('}')
}
