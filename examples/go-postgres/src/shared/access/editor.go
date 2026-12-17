package access

import (
	"context"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
)

func Editor(ctx context.Context, call operations.Call) (operations.Scope, error) {
	if call.Account != nil {
		return Staff(ctx, call)
	}
	if call.Principal != "editor" {
		return operations.Scope{}, operations.Denied()
	}
	return operations.Scope{}, ctx.Err()
}
