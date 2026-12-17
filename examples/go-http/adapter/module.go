package adapter

import (
	"context"
	"net/http"
	"srijika.local/service/model"
)

// Module shares the same request limits with optional first-party endpoints.
type Module func(context.Context, model.Request) (reply model.Reply, setCookie string)

func (a *Adapter) Extra(module Module) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { a.handle(w, r, module) })
}
func (a *Adapter) handle(w http.ResponseWriter, r *http.Request, module Module) {
	select {
	case a.slots <- struct{}{}:
		defer func() { <-a.slots }()
	default:
		Reject(w, 503)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), a.deadline)
	defer cancel()
	a.serve(ctx, w, r, module)
}
