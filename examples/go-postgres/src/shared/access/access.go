package access

import (
	"context"
	"crypto/subtle"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"os"
	"strings"
)

func Identify(ctx context.Context, req operations.Request) (string, error) {
	token, ok := strings.CutPrefix(req.Headers["authorization"], "Bearer ")
	if !ok || token == "" {
		return "", operations.Denied()
	}
	actor := ""
	for _, role := range []string{"reader", "editor", "scoped"} {
		secret := os.Getenv("SRIJIKA_" + strings.ToUpper(role) + "_TOKEN")
		if subtle.ConstantTimeCompare([]byte(token), []byte(secret)) == 1 {
			if actor != "" {
				return "", operations.Denied()
			}
			actor = role
		}
	}
	if actor == "" {
		return "", operations.Denied()
	}
	return actor, ctx.Err()
}
