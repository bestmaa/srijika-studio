package adapter

import (
	"context"
	"net/http"

	"srijika.local/service"
)

func (a *Adapter) Handler(op service.Operation) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != op.Method {
			Reject(w, 405)
			return
		}
		if !matches(op, r) {
			Reject(w, 404)
			return
		}
		select {
		case a.slots <- struct{}{}:
			defer func() { <-a.slots }()
		default:
			Reject(w, 503)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), a.deadline)
		defer cancel()

		a.serve(ctx, w, r)
	})
}
