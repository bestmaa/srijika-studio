package operations

import (
	"context"
	"slices"
)

func (s *Service) CapabilitiesFor(ctx context.Context, actor Actor, resource, id string) Reply {
	if id != "" && (resource == "" || !validUUID(id)) || resource != "" && !slices.ContainsFunc(s.routes, func(r endpoint) bool { return r.Resource == resource }) {
		return reject(problem(404, "Unknown record or resource."))
	}
	results := map[string]map[string]any{}
	for _, r := range s.routes {
		if r.Path != r.Canonical || resource != "" && r.Resource != resource || !actor.allows(r) {
			continue
		}
		fields, err := s.capability(ctx, r, actor, id)
		if err != nil {
			return reject(err)
		}
		if fields == nil {
			continue
		}
		if results[r.Resource] == nil {
			results[r.Resource] = map[string]any{}
		}
		results[r.Resource][r.Operation.Operation] = map[string]any{"fields": fields}
	}
	return describe(results)
}
