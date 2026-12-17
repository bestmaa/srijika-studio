package operations

import "regexp"

var identifier = regexp.MustCompile("^[a-z][a-z0-9_]{0,62}$")
var actionName = regexp.MustCompile("^[a-z][a-z0-9-]*$")

func validFields(fields map[string]Field, input bool) bool {
	for key, f := range fields {
		if !identifier.MatchString(key) {
			return false
		}
		switch f.Type {
		case "boolean", "integer", "text", "timestamp", "uuid":
		default:
			return false
		}
		if f.Private && (f.Sort || f.Filter || f.Writable) {
			return false
		}
		if f.Primary != (!input && key == "id") {
			return false
		}
	}
	id := fields["id"]
	return input || id.Primary && id.Type == "uuid" && !id.Private && !id.Writable
}
