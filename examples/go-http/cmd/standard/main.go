package main

import (
	"example.org/orders-http/server"
	"example.org/orders-http/standard"
)

func main() {
	server.Run(standard.Router)
}
