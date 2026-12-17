package operations

import (
	"encoding/json"
	"slices"
)

type Operation struct{ Method, Path, Resource, Operation, Policy string }
type endpoint struct {
	Operation
	Canonical, Action string
	Success           int
	Fields, Input     map[string]Field
}
type Registry struct{ routes []endpoint }

func Parse(data []byte) (*Registry, error) {
	var r Registry
	if json.Unmarshal(data, &r.routes) != nil || len(r.routes) == 0 {
		return nil, Internal()
	}
	for i, route := range r.routes {
		if !actionName.MatchString(route.Policy) || !validRoute(route) || slices.ContainsFunc(r.routes[:i], route.overlaps) {
			return nil, Internal()
		}
	}
	if !r.consistent() {
		return nil, Internal()
	}
	return &r, nil
}
