package gateways

import (
	"bytes"
	"encoding/json"
	"io"
	"unicode/utf8"
)

func decode(data []byte) (map[string]any, bool) {
	if !utf8.Valid(data) {
		return nil, false
	}
	d := json.NewDecoder(bytes.NewReader(data))
	d.UseNumber()
	v, valid := read(d, 0)
	obj, ok := v.(map[string]any)
	_, end := d.Token()
	return obj, valid && ok && end == io.EOF
}
