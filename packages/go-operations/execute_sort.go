package operations

import (
	"strconv"
	"strings"
)

func orderBy(name string, desc bool) string {
	direction := " ASC"
	if desc {
		direction = " DESC"
	}
	sort := column(name) + direction
	if name != "id" {
		sort += `, "id" ASC`
	}
	return sort
}

func filterValue(field Field, raw string) any {
	if field.Type == "boolean" && (raw == "true" || raw == "false") {
		return raw == "true"
	}
	if field.Type == "integer" && !strings.HasPrefix(raw, "+") {
		if value, err := strconv.ParseInt(raw, 10, 32); err == nil {
			return int32(value)
		}
	}
	return raw
}
