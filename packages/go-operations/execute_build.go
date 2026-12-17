package operations

import (
	"maps"
	"slices"
)

func buildPlan(call Call, scope Scope) (*queryPlan, error) {
	p := &queryPlan{
		call: call, scope: scope, limit: 25, sort: `"id" ASC`,
		table: `"srijika_data".` + column(call.Resource),
	}
	for _, key := range slices.Sorted(maps.Keys(scope.Filter)) {
		value, err := parameter(call.Fields, key, scope.Filter[key])
		if err != nil {
			return nil, err
		}
		p.equal(key, value)
	}
	if call.ID != "" {
		value, err := parameter(call.Fields, "id", call.ID)
		if err != nil {
			return nil, err
		}
		p.equal("id", value)
	}
	return p, p.options()
}
