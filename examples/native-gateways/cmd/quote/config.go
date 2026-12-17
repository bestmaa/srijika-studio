package main

import (
	"context"
	"fmt"
	"github.com/bestmaa/srijika-studio/packages/go-gateways"
	"os"
	"runtime"
)

func endpoints() map[string]gateways.Binding {
	path := "bin/shipping"
	if runtime.GOOS == "windows" {
		path += ".exe"
	}
	b := gateways.Binding{Executables: map[string]string{gateways.Platform(): path}}
	if url := os.Getenv("SHIPPING_URL"); url != "" {
		b = gateways.Binding{URL: url}
	}
	return map[string]gateways.Binding{"shipping": b}
}
func main() {
	if run(context.Background()) != nil {
		fmt.Fprintln(os.Stderr, "Check ORDER_ID, GRAMS, gateway bindings and the database.")
		os.Exit(1)
	}
}
