package main

import (
	"os"
	"strconv"

	"github.com/bestmaa/srijika-studio/packages/go-gateways"
)

type host struct {
	client *gateways.Client
	input  []byte
}

func open() (host, bool) {
	config, err := os.ReadFile("srijika.gateways.json")
	port, invalid := strconv.ParseUint(os.Getenv("SRIJIKA_QUOTE_PORT"), 10, 16)
	input, failed := os.ReadFile("orders.json")
	if err != nil || invalid != nil || failed != nil {
		return host{}, false
	}
	endpoint := "http://127.0.0.1:" + strconv.FormatUint(port, 10) + "/quote"
	client, err := gateways.New(".", config, map[string]gateways.Binding{"shipping": {URL: endpoint}})
	return host{client, input}, err == nil
}

func main() {
	if !run() {
		os.Exit(1)
	}
}
