package operations

import (
	"bytes"
	"encoding/json"
	"maps"
	"slices"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func object(input json.RawMessage) (storage.Row, error) {
	var values storage.Row
	decoder := json.NewDecoder(bytes.NewReader(input))
	decoder.UseNumber()
	if decoder.Decode(&values) != nil || values == nil {
		return nil, problem(400, "Expected a JSON object.")
	}
	return values, nil
}

func required(fields map[string]Field, values storage.Row) error {
	for _, key := range slices.Sorted(maps.Keys(fields)) {
		field := fields[key]
		if field.Required && !field.Primary && values[key] == nil {
			return problem(400, "Required field: "+key)
		}
	}
	return nil
}
