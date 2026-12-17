package main

import (
	"context"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
)

func (a *app) bind(hooks *operations.Hooks) {
	external := hooks.Authenticate
	hooks.Authenticate = func(ctx context.Context, req operations.Request) (string, error) {
		if _, supplied := req.Headers["authorization"]; supplied {
			if err := a.local.CheckOrigin(req); err != nil {
				return "", err
			}
			return external(ctx, req)
		}
		user, err := a.local.Principal(ctx, req)
		if err != nil {
			return "", err
		}
		if user == nil || !user.Owner {
			return "", operations.Denied()
		}
		return "editor", nil
	}
}
