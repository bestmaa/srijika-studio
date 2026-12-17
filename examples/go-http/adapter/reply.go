package adapter

import (
	"context"
	"net/http"
	"srijika.local/service/model"
)

func (module Module) respond(ctx context.Context, w http.ResponseWriter, req model.Request) {
	reply, cookie := module(ctx, req)
	if ctx.Err() != nil {
		Reject(w, 504)
		return
	}
	if cookie != "" && reply.Status == 200 && validHeader(cookie) {
		w.Header().Set("Set-Cookie", cookie)
	}
	switch reply.Status {
	case 401, 429:
		send(w, reply.Status, reply.Body)
	default:
		respond(w, reply)
	}
}
