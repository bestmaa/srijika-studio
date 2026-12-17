package standard

import (
	"net/http"

	"example.org/orders-http/adapter"
	"example.org/orders-http/routing"
	"srijika.local/service"
)

func Mount(mux *http.ServeMux, a *adapter.Adapter) {
	paths := map[string]bool{}
	for _, op := range service.Operations() {
		pattern := routing.Pattern(op.Path)
		mux.Handle(op.Method+" "+pattern, a.Handler(op))
		if !paths[pattern] {
			paths[pattern] = true
			mux.HandleFunc(pattern, func(w http.ResponseWriter, _ *http.Request) { adapter.Reject(w, 405) })
		}
	}
}

func Router(a *adapter.Adapter) http.Handler {
	mux := http.NewServeMux()
	Mount(mux, a)
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) { adapter.Reject(w, 404) })
	return routing.Canonical(mux)
}
