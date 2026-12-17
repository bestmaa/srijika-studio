package access

import (
	"context"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
)

// The command is local only. Network hosts must authenticate their caller.
func Local(ctx context.Context, req operations.Request) (string, error) { return "operator", ctx.Err() }
func Operator(ctx context.Context, call operations.Call) (operations.Scope, error) {
	if call.Principal != "operator" {
		return operations.Scope{}, operations.Denied()
	}
	return operations.Scope{}, ctx.Err()
}
