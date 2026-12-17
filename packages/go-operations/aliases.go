package operations

import "maps"

// Aliases must share the canonical policy, action and field contract.
func (r *Registry) consistent() bool {
	targets := make(map[string]endpoint)
	for _, e := range r.routes {
		if e.Canonical == e.Path {
			targets[e.Method+" "+e.Path] = e
		}
	}
	for _, e := range r.routes {
		target, ok := targets[e.Method+" "+e.Canonical]
		if !ok || e.Policy != target.Policy || e.Action != target.Action || !maps.Equal(e.Fields, target.Fields) ||
			(e.Input == nil) != (target.Input == nil) || !maps.Equal(e.Input, target.Input) {
			return false
		}
	}
	return true
}
