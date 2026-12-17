package operations

import (
	"strings"

	storage "github.com/bestmaa/srijika-studio/packages/go-storage"
)

func (p *queryPlan) insert(keys []string, input storage.Row) string {
	p.args = nil
	prefix := "INSERT INTO " + p.table
	if len(keys) == 0 {
		return prefix + " DEFAULT VALUES"
	}
	var fields, slots []string
	for _, key := range keys {
		fields = append(fields, column(key))
		slots = append(slots, p.bind(input[key]))
	}
	return prefix + " (" + strings.Join(fields, ",") + ") VALUES (" + strings.Join(slots, ",") + ")"
}
