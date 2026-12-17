package listener

import (
	"net/http"
	"time"
)

func server(handler http.Handler, deadline time.Duration) *http.Server {
	return &http.Server{
		Handler: handler, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 30 * time.Second,
		ReadTimeout: deadline + 5*time.Second, WriteTimeout: deadline + 5*time.Second,
		MaxHeaderBytes: 32 << 10,
	}
}

func Serve(handler http.Handler, port int, deadline time.Duration) error {
	return Listen(port, deadline, func(string) (http.Handler, error) { return handler, nil })
}
