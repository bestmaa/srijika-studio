package operations

import (
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"maps"
)

type Service struct {
	db     storage.Database
	routes []endpoint
	hooks  Hooks
}

func (r *Registry) New(db storage.Database, hooks Hooks) (*Service, error) {
	if db == nil || (hooks.Authenticate == nil && hooks.Resolve == nil) || len(r.routes) == 0 {
		return nil, Internal()
	}
	for _, route := range r.routes {
		if hooks.Policies[route.Policy] == nil || route.Action != "" && hooks.Actions[route.Action] == nil {
			return nil, Internal()
		}
	}
	hooks.Actions = maps.Clone(hooks.Actions)
	hooks.Policies = maps.Clone(hooks.Policies)
	return &Service{db, r.routes, hooks}, nil
}
