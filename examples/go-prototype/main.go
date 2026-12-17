package main

import (
	"log"
	"net"
	"os"
)

func main() {
	if len(os.Args) != 2 {
		log.Fatal("Usage: orders <orders.json>")
	}
	data, err := os.ReadFile(os.Args[1])
	if err != nil {
		log.Fatal("Cannot read the Orders model.")
	}
	api, err := newAPI(data)
	if err != nil {
		log.Fatal(err)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Fatal(err)
	}
	if err := serve(listener, api); err != nil {
		log.Fatal(err)
	}
}
