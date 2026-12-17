package access

import (
	"context"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func Reader(ctx context.Context, call operations.Call) (operations.Scope, error) {
	switch call.Principal {
	case "editor", "reader":
		return operations.Scope{}, ctx.Err()
	case "scoped":
		if call.Resource == "orders" {
			return operations.Scope{Filter: storage.Row{"note": "Beta updated"},
				Readable: []string{"id", "note"}, Writable: []string{}}, ctx.Err()
		}
	}
	return operations.Scope{}, operations.Denied()
}
func Editor(ctx context.Context, call operations.Call) (operations.Scope, error) {
	if call.Principal != "editor" {
		return operations.Scope{}, operations.Denied()
	}
	return operations.Scope{}, ctx.Err()
}
