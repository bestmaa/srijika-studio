package cache

import (
	"slices"
	"strings"
)

type probe struct {
	stamp
	key    Key
	fields []string
}

func (s stamp) scope(rec Record, scope Scope) probe {
	p := probe{fields: slices.Clone(scope.Fields)}
	if !scope.Cacheable || !s.valid() || len(scope.Fields) == 0 {
		return p
	}
	parts := []string{rec.Tenant, rec.Resource, rec.ID, scope.Actor, scope.Policy}
	for _, x := range append(parts, scope.Fields...) {
		if strings.TrimSpace(x) == "" {
			return p
		}
	}
	p.stamp = s
	p.key = s.key(scope)
	return p
}
