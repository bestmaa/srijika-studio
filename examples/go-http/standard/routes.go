package standard

import (
	"net/http"

	"example.org/orders-http/adapter"
	"example.org/orders-http/routing"
	"srijika.local/service"
)

func Mount(mux *http.ServeMux, a *adapter.Adapter) {
	Register(mux, a, 405)
}

func Register(mux *http.ServeMux, a *adapter.Adapter, missing int) {
	register(mux, a, service.Operations(), missing)
}
func register(mux *http.ServeMux, a *adapter.Adapter, ops []service.Operation, missing int) {
	paths := map[string]bool{}
	for _, op := range ops {
		pattern := routing.Pattern(op.Path)
		mux.Handle(op.Method+" "+pattern, a.Handler(op))
		// A method-free fallback can overlap a literal alias for a different method.
		if missing != 404 && !paths[pattern] {
			paths[pattern] = true
			mux.HandleFunc(pattern, func(w http.ResponseWriter, _ *http.Request) { adapter.Reject(w, missing) })
		}
	}
}
