package adapter

import (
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
		a.handle(w, r, nil)
	})
}
