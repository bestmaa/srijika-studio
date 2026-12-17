package router

import (
	"net/http"

	"example.org/orders-http/adapter"
	"example.org/orders-http/routing"
	"github.com/go-chi/chi/v5"
	"srijika.local/service"
)

func Mount(mux chi.Router, a *adapter.Adapter) {
	for _, op := range service.Operations() {
		mux.Method(op.Method, routing.Pattern(op.Path), a.Handler(op))
	}
}

func Router(a *adapter.Adapter) http.Handler {
	mux := chi.NewRouter()
	mux.NotFound(func(w http.ResponseWriter, _ *http.Request) { adapter.Reject(w, 404) })
	mux.MethodNotAllowed(func(w http.ResponseWriter, _ *http.Request) { adapter.Reject(w, 405) })
	Mount(mux, a)
	return routing.Canonical(mux)
}
