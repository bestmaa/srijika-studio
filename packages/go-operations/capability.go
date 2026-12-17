package operations

import (
	"context"
	"strings"
)

func (s *Service) capability(ctx context.Context, r endpoint, actor Actor, id string) (map[string]any, error) {
	call := Call{Resource: r.Resource, Operation: r.Operation.Operation, Policy: r.Policy, Principal: actor.Principal, Account: actor.Account,
		Method: r.Method, Path: r.Path, Canonical: r.Path, Fields: r.Fields, InputFields: r.Input}
	if strings.Contains(r.Path, "/:id") {
		call.ID = id
	}
	scope, err := s.hooks.Policies[r.Policy](ctx, call.clone())
	if err != nil {
		if reject(err).Status == 403 {
			return nil, nil
		}
		return nil, err
	}
	if call.ID != "" {
		ok, err := s.visible(ctx, call, scope)
		if err != nil || !ok {
			return nil, err
		}
	}
	return s.fieldsFor(call, scope), nil
}
