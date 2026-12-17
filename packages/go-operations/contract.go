package operations

import (
	"encoding/json"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"net/url"
)

type Field struct {
	Type, References                                   string
	Private, Writable, Required, Primary, Sort, Filter bool
}
type Call struct {
	Account                                                             *Account
	Resource, Operation, ID, Policy, Principal, Method, Path, Canonical string
	Fields, InputFields                                                 map[string]Field
	Query                                                               url.Values
	Input                                                               json.RawMessage
}
type Scope struct {
	Filter             storage.Row
	Readable, Writable []string
}
