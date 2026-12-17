package operations

import (
	"context"
	"net/url"
)

func (s *Service) run(ctx context.Context, r endpoint, id, query, actor string, body []byte) Reply {
	params, err := url.ParseQuery(query)
	if err != nil {
		return reject(problem(400, "Invalid query parameters."))
	}
	call := Call{Resource: r.Resource, Operation: r.Operation.Operation, ID: id, Policy: r.Policy,
		Principal: actor, Method: r.Method, Path: r.Path, Canonical: r.Canonical, Fields: r.Fields,
		InputFields: r.Input, Query: params, Input: body}
	scope, err := s.hooks.Policies[r.Policy](ctx, call.clone())
	if err != nil {
		return reject(err)
	}
	return s.transact(ctx, r, call, scope)
}
