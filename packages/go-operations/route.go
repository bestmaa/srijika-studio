package operations

import (
	"regexp"
	"strings"
)

var template = regexp.MustCompile("^/api/[a-zA-Z0-9][a-zA-Z0-9_-]*(/(:id|[a-zA-Z0-9][a-zA-Z0-9_-]*))*$")

func validRoute(r endpoint) bool {
	name := r.Operation.Operation
	v, builtin := crud[name]
	if !builtin {
		if !actionName.MatchString(name) || r.Action != r.Resource+"."+name {
			return false
		}
		v = verb{"POST", "/:id/" + name, 200}
	} else if r.Action != "" || r.Input != nil {
		return false
	}
	path, slash := strings.CutSuffix(r.Path, "/")
	return identifier.MatchString(r.Resource) && validFields(r.Fields, false) && validFields(r.Input, true) &&
		r.Method == v.method && r.Success == v.status && r.Canonical == "/api/"+r.Resource+v.suffix &&
		slash == r.PreserveTrailingSlash && template.MatchString(path) && strings.Count(r.Path, "/:id") == strings.Count(v.suffix, "/:id")
}
