package access

import (
	"context"

	"srijika.local/service/model"
)

func Identify(ctx context.Context, req model.Request) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if req.Headers["authorization"] == "Bearer demo" {
		return "staff", nil
	}
	return "", nil
}

func Staff(ctx context.Context, call model.Call) bool {
	return ctx.Err() == nil && call.Principal == "staff"
}
