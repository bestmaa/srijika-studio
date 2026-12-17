package access

import (
	"context"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

func Staff(ctx context.Context, call operations.Call) (operations.Scope, error) {
	if call.Account == nil {
		return operations.Scope{}, operations.Denied()
	}
	if call.Account.Owner || call.Account.Username != "limited.staff" {
		return operations.Scope{}, ctx.Err()
	}
	if call.Resource == "orders" {
		switch call.Operation {
		case "list", "read", "update":
			return operations.Scope{
				Filter:   storage.Row{"note": "Beta updated"},
				Readable: []string{"id", "note"},
				Writable: []string{},
			}, ctx.Err()
		}
	}
	return operations.Scope{}, operations.Denied()
}
