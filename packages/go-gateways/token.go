package gateways

import "encoding/json"

func read(d *json.Decoder, depth int) (any, bool) {
	if depth > 6 {
		return nil, false
	}
	token, err := d.Token()
	switch token {
	case json.Delim('{'):
		return object(d, depth)
	case json.Delim('['):
		return array(d, depth)
	}
	return token, err == nil
}
