package standard

import (
	"example.org/orders-http/adapter"
	"example.org/orders-http/routing"
	"net/http"
)

func Router(a *adapter.Adapter) http.Handler {
	mux := http.NewServeMux()
	Mount(mux, a)
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) { adapter.Reject(w, 404) })
	return routing.Canonical(mux)
}
