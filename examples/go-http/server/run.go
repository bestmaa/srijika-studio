package server

import (
	"fmt"
	"net/http"
	"os"

	"example.org/orders-http/adapter"
	"srijika.local/service"
)

func Run(router func(*adapter.Adapter) http.Handler) {
	port, limit, deadline := settings()
	host, err := adapter.New(service.New(service.NewMemory()), adapter.Options{Concurrency: limit, Deadline: deadline})
	if err != nil {
		fmt.Fprintln(os.Stderr, "Invalid concurrency or deadline.")
		os.Exit(2)
	}
	if err := serve(router(host), port, deadline); err != nil {
		fmt.Fprintln(os.Stderr, "HTTP server stopped unexpectedly.")
		os.Exit(1)
	}
}
