package operations

import (
	"maps"
	"slices"
	"strconv"
)

func (p *queryPlan) options() error {
	for _, key := range slices.Sorted(maps.Keys(p.call.Query)) {
		values := p.call.Query[key]
		if p.call.Operation != "list" || len(values) != 1 {
			return problem(400, "Invalid query parameters.")
		}
		if key == "limit" || key == "offset" {
			number, err := strconv.ParseUint(values[0], 10, 53)
			if err != nil || (key == "limit" && (number < 1 || number > 100)) {
				return problem(400, "Invalid pagination.")
			}
			if key == "limit" {
				p.limit = int64(number)
			} else {
				p.offset = int64(number)
			}
		} else if err := p.option(key, values[0]); err != nil {
			return err
		}
	}
	return nil
}
