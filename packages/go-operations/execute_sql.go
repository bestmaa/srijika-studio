package operations

import (
	"maps"
	"slices"
	"strings"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func column(key string) string {
	return `"` + strings.ReplaceAll(key, `"`, `""`) + `"`
}

func (p *queryPlan) statement(input storage.Row) string {
	keys := slices.Sorted(maps.Keys(input))
	if p.call.Operation == "create" {
		return p.insert(keys, input)
	}
	assignments := make([]string, 0, len(keys))
	for _, key := range keys {
		assignments = append(assignments, column(key)+" = "+p.bind(input[key]))
	}
	return "UPDATE " + p.table + " SET " + strings.Join(assignments, ",") + p.condition
}
