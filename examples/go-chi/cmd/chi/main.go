package main

import (
	"example.org/orders-chi/router"
	"example.org/orders-http/server"
)

func main() {
	server.Run(router.Router)
}
