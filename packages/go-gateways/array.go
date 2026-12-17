package gateways

import "encoding/json"

func array(d *json.Decoder, depth int) (any, bool) {
	var result []any
	for d.More() {
		v, ok := read(d, depth+1)
		if !ok {
			return nil, false
		}
		result = append(result, v)
	}
	end, err := d.Token()
	return result, err == nil && end == json.Delim(']')
}
