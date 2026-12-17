package main

import (
	"context"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
)

func (a *app) bind(hooks *operations.Hooks) {
	external := hooks.Authenticate
	hooks.Resolve = func(ctx context.Context, req operations.Request) (operations.Actor, error) {
		if _, supplied := req.Headers["authorization"]; supplied {
			if err := a.local.CheckOrigin(req); err != nil {
				return operations.Actor{}, err
			}
			name, err := external(ctx, req)
			return operations.Actor{Principal: name, Permit: func(string, string) bool { return true }}, err
		}
		grant, err := a.local.Access(ctx, req)
		if err != nil {
			return operations.Actor{}, err
		}
		if grant == nil {
			return operations.Actor{}, operations.Denied()
		}
		return managed(grant), nil
	}
}
