package main

import (
	"fmt"
	"os"
)

func main() {
	if run() != nil {
		fmt.Fprintln(os.Stderr, "Orders stopped.")
		os.Exit(1)
	}
}
