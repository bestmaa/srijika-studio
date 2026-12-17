export const goRequest = String.raw`package model

import (
	"bytes"
	"encoding/json"
	"strings"
)

// Decode before collapsing JSON keys into a map, especially for repeated credentials.
func requestFields(data []byte, visit func(string, *json.Decoder) bool) bool {
	d := json.NewDecoder(bytes.NewReader(data))
	if start, err := d.Token(); err != nil || start != json.Delim('{') {
		return false
	}
	seen := make(map[string]bool)
	for d.More() {
		key, err := d.Token()
		name, ok := key.(string)
		name = strings.ToLower(name)
		if err != nil || !ok || seen[name] || !visit(name, d) {
			return false
		}
		seen[name] = true
	}
	end, err := d.Token()
	return err == nil && end == json.Delim('}')
}

func (dst *Request) UnmarshalJSON(data []byte) error {
	var req Request
	valid := requestFields(data, func(key string, d *json.Decoder) bool {
		switch key {
		case "method":
			return d.Decode(&req.Method) == nil
		case "path":
			return d.Decode(&req.Path) == nil
		case "body":
			return d.Decode(&req.Body) == nil
		case "headers":
			var raw json.RawMessage
			req.Headers = make(map[string]string)
			return d.Decode(&raw) == nil && requestFields(raw, func(name string, headers *json.Decoder) bool {
				value, err := headers.Token()
				text, ok := value.(string)
				req.Headers[name] = text
				return err == nil && ok
			})
		}
		return false
	})
	if !valid {
		return ErrInvalid
	}
	*dst = req
	return nil
}

func (req *Request) NormalizeHeaders() error {
	headers := make(map[string]string, len(req.Headers))
	for name, value := range req.Headers {
		key := strings.ToLower(name)
		if _, duplicate := headers[key]; duplicate {
			return ErrInvalid
		}
		headers[key] = value
	}
	req.Headers = headers
	return nil
}
`;
