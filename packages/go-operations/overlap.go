package operations

import "strings"

func (r endpoint) overlaps(other endpoint) bool {
	a, b := strings.Split(r.Path, "/"), strings.Split(other.Path, "/")
	if r.Method != other.Method || r.PreserveTrailingSlash != other.PreserveTrailingSlash || len(a) != len(b) {
		return false
	}
	for i, part := range a {
		if part != b[i] && part != ":id" && b[i] != ":id" {
			return false
		}
	}
	return true
}
