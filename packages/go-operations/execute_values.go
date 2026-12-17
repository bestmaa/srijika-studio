package operations

import (
	"maps"
	"slices"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (p *queryPlan) values() (storage.Row, error) {
	input, err := object(p.call.Input)
	if err != nil {
		return nil, err
	}
	for _, key := range slices.Sorted(maps.Keys(input)) {
		if !writable(key, p.call.Fields[key], p.scope) {
			return nil, problem(400, "Field cannot be written: "+key)
		}
		typed, err := parameter(p.call.Fields, key, input[key])
		if err != nil {
			return nil, err
		}
		input[key] = typed
	}
	return input, p.guard(input)
}
