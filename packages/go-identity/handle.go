package identity

import (
	"context"
	operations "github.com/bestmaa/srijika-studio/packages/go-operations"
	"strings"
)

func (l *Local) Handle(ctx context.Context, req operations.Request) (result Outcome) {
	defer func() {
		if recover() != nil {
			result = failed(internal())
		}
	}()
	if err := req.NormalizeHeaders(); err != nil {
		return reject(400, "Invalid request.")
	}
	path, _, _ := strings.Cut(req.Path, "?")
	action, ok := strings.CutPrefix(path, "/api/_modules/")
	setup := action == "auth/bootstrap" || action == "auth/status"
	if !ok || !strings.HasPrefix(action, "auth/") || (!l.admin && setup) {
		return reject(404, "Unknown route.")
	}
	body, err := l.payload(req)
	if err != nil {
		return failed(err)
	}
	return l.module(ctx, req, strings.TrimPrefix(action, "auth/"), body)
}
