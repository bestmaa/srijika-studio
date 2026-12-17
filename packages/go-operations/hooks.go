package operations

import (
	"context"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

type Action func(context.Context, storage.Transaction, Call, storage.Row) (storage.Row, error)
type Policy func(context.Context, Call) (Scope, error)
type Hooks struct {
	Resolve      func(context.Context, Request) (Actor, error)
	Authenticate func(context.Context, Request) (string, error)
	Policies     map[string]Policy
	Actions      map[string]Action
}
