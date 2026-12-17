package main

import (
	"flag"
	"fmt"
	"os"
)

type config struct {
	port   int
	direct bool
	root   string
}

func main() {
	if err := run(); err != nil && err != flag.ErrHelp {
		message := "Orders stopped."
		if err == historyError {
			message = err.Error()
		}
		fmt.Fprintln(os.Stderr, message)
		os.Exit(1)
	}
}
