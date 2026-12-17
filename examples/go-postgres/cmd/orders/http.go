package main

import (
	"example.org/orders-http/listener"
	"net/http"
	"os"
	"time"
)

func (h health) serve(port int, root string) error {
	const deadline = 5 * time.Second
	return listener.Listen(port, deadline, func(origin string) (http.Handler, error) {
		a, err := application(h.db, root, origin)
		if err != nil {
			return nil, err
		}
		handler, err := a.router(deadline, h)
		if err != nil {
			return nil, err
		}
		return trace(handler, os.Stderr), nil
	})
}
