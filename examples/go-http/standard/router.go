package standard

import (
	"example.org/orders-http/adapter"
	"example.org/orders-http/routing"
	"net/http"
	"srijika.local/service"
)

func Mount(mux *http.ServeMux, a *adapter.Adapter) {
	Register(mux, a, 405)
}

// WithAliases mounts the standard operations and handles slash aliases as exact routes.
func WithAliases(mux *http.ServeMux, a *adapter.Adapter, missing int) http.Handler {
	ops := service.Operations()
	register(mux, a, ops, missing)
	return a.WithTrailingSlashes(routing.Canonical(mux), ops)
}

func Router(a *adapter.Adapter) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) { adapter.Reject(w, 404) })
	return WithAliases(mux, a, 405)
}
