package operations

import (
	"context"
	"encoding/json"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"net/url"
)

type Field struct {
	Type, References                                   string
	Private, Writable, Required, Primary, Sort, Filter bool
}
type Call struct {
	Resource, Operation, ID, Policy, Principal, Method, Path, Canonical string
	Fields, InputFields                                                 map[string]Field
	Query                                                               url.Values
	Input                                                               json.RawMessage
}
type Scope struct {
	Filter             storage.Row
	Readable, Writable []string
}
type Action func(context.Context, storage.Transaction, Call, storage.Row) (storage.Row, error)
type Policy func(context.Context, Call) (Scope, error)
type Hooks struct {
	Authenticate func(context.Context, Request) (string, error)
	Policies     map[string]Policy
	Actions      map[string]Action
}
