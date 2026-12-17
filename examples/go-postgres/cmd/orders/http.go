package main

import (
	"example.org/orders-http/listener"
	"github.com/bestmaa/srijika-studio/packages/go-storage"
	"net/http"
	"time"
)

func serve(db storage.Database, port int, root string) error {
	const deadline = 5 * time.Second
	return listener.Listen(port, deadline, func(origin string) (http.Handler, error) {
		a, err := application(db, root, origin)
		if err != nil {
			return nil, err
		}
		return a.router(deadline)
	})
}
