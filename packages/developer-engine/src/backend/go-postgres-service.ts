export const postgresService = (bound: boolean) => String.raw`package service

import (
	"context"
	_ "embed"

	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"srijika.local/service/model"
)

//go:embed routes.json
var routes []byte

type Operation = operations.Operation
type Service struct{ dispatch *operations.Service }

func Operations() []Operation {
	r, err := operations.Parse(routes)
	if err != nil {
		return nil
	}
	return r.Operations()
}
${
  bound
    ? ''
    : `func New(db storage.Database) (*Service, error) {
	return NewWithBindings(db, Bindings())
}
`
}func NewWithBindings(db storage.Database, hooks operations.Hooks) (*Service, error) {
	r, err := operations.Parse(routes)
	if err != nil {
		return nil, err
	}
	d, err := r.New(db, hooks)
	if err != nil {
		return nil, err
	}
	return &Service{d}, nil
}
func (s *Service) Capabilities(ctx context.Context, principal, resource, id string) operations.Reply {
	return s.dispatch.Capabilities(ctx, principal, resource, id)
}
func (s *Service) CapabilitiesFor(ctx context.Context, actor operations.Actor, resource, id string) operations.Reply {
	return s.dispatch.CapabilitiesFor(ctx, actor, resource, id)
}
func (s *Service) Dispatch(ctx context.Context, req model.Request) model.Reply {
	return model.Reply(s.dispatch.Dispatch(ctx, operations.Request(req)))
}
`;
