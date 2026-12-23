package operations

import (
	"strings"
	"testing"
)

func TestExactAliasCatalog(t *testing.T) {
	alias := slashRow()
	for _, invalid := range []string{
		strings.Replace(alias, "true", "false", 1),
		strings.Replace(alias, ":id/", ":id//", 1),
		strings.Replace(alias, ":id/", ":id", 1),
		strings.Replace(alias, ":id/", ":id/../", 1),
		strings.Replace(alias, ":id/", ":id/%2F/", 1),
		alias + "," + alias,
	} {
		if _, err := Parse([]byte("[" + catalogRow + "," + invalid + "]")); err == nil {
			t.Fatal("accepted ambiguous path", invalid)
		}
	}
}
