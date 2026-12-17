package adapter

import (
	"context"
	"net/http"

	"srijika.local/service/model"
)

func (a *Adapter) serve(ctx context.Context, w http.ResponseWriter, r *http.Request) {
	defer recoverReply(w)
	h, ok := headers(r)
	if !ok {
		Reject(w, 400)
		return
	}
	body, status := read(ctx, w, r, h["content-type"])
	if status != 0 {
		Reject(w, status)
		return
	}
	req := model.Request{Method: r.Method, Path: r.URL.RequestURI(), Headers: h, Body: body}
	reply := a.dispatcher.Dispatch(ctx, req)
	if ctx.Err() != nil {
		Reject(w, 504)
		return
	}
	respond(w, reply)
}
