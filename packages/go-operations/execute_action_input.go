package operations

import (
	"bytes"
	"encoding/json"
	"maps"
	"slices"
)

func checkedAction(call Call) (json.RawMessage, error) {
	body := bytes.TrimSpace(call.Input)
	if len(body) == 0 || string(body) == "null" {
		body = []byte("{}")
	}
	values, err := object(body)
	if err != nil || call.InputFields == nil {
		return body, err
	}
	for _, key := range slices.Sorted(maps.Keys(values)) {
		value, err := parameter(call.InputFields, key, values[key])
		if err != nil {
			return nil, err
		}
		values[key] = value
	}
	if err := required(call.InputFields, values); err != nil {
		return nil, err
	}
	return json.Marshal(values)
}
