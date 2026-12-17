package main

import (
	"example.org/orders-http/adapter"
	"example.org/orders-http/routing"
	"example.org/orders-http/standard"
	"net/http"
	"time"
)

func (a *app) router(deadline time.Duration, h health) (http.Handler, error) {
	host, err := adapter.New(a, adapter.Options{Concurrency: 32, Deadline: deadline})
	if err != nil {
		return nil, err
	}
	mux := http.NewServeMux()
	standard.Register(mux, host, 404)
	mux.HandleFunc("GET /readyz", h.readiness())
	if a.local != nil {
		mux.Handle("/api/_modules/", host.Extra(a.module))
	}
	if a.admin {
		mux.Handle("/api/_admin/", host.Extra(a.module))
	}
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) { adapter.Reject(w, 404) })
	return a.static(routing.Canonical(mux))
}
