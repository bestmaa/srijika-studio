package adapter

import (
	"context"
	"net/http"
)

func (a *Adapter) serve(ctx context.Context, w http.ResponseWriter, r *http.Request, module Module) {
	defer recoverReply(w)
	req, ok := parse(ctx, w, r)
	if !ok {
		return
	}
	if module != nil {
		module.respond(ctx, w, req)
		return
	}
	reply := a.dispatcher.Dispatch(ctx, req)
	if ctx.Err() != nil {
		Reject(w, 504)
		return
	}
	respond(w, reply)
}
