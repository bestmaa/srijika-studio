package adapter

import (
	"context"
	"net/http"

	"srijika.local/service/model"
)

func parse(ctx context.Context, w http.ResponseWriter, r *http.Request) (model.Request, bool) {
	h, ok := headers(r)
	if !ok {
		Reject(w, 400)
		return model.Request{}, false
	}
	body, status := read(ctx, w, r, h["content-type"])
	if status != 0 {
		Reject(w, status)
		return model.Request{}, false
	}
	req := model.Request{Method: r.Method, Path: r.URL.RequestURI(), Headers: h, Body: body}
	return req, true
}
