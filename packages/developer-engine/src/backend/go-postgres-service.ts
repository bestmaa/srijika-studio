export const postgresService = String.raw`package service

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
func New(db storage.Database) (*Service, error) {
	r, err := operations.Parse(routes)
	if err != nil {
		return nil, err
	}
	d, err := r.New(db, Bindings())
	if err != nil {
		return nil, err
	}
	return &Service{d}, nil
}
func (s *Service) Dispatch(ctx context.Context, req model.Request) model.Reply {
	return model.Reply(s.dispatch.Dispatch(ctx, operations.Request(req)))
}
`;
