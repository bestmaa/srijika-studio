package main

import (
	"example.org/orders-http/adapter"
	"example.org/orders-http/listener"
	"example.org/orders-http/routing"
	"example.org/orders-http/standard"
	"net/http"
	"time"
)

func serve(s adapter.Dispatcher, port int) error {
	const deadline = 5 * time.Second
	a, err := adapter.New(s, adapter.Options{Concurrency: 32, Deadline: deadline})
	if err != nil {
		return err
	}
	mux := http.NewServeMux()
	standard.Register(mux, a, 404)
	mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) { adapter.Reject(w, 404) })
	return listener.Serve(routing.Canonical(mux), port, deadline)
}
