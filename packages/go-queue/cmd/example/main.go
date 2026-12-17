package main

import (
	"fmt"
	"os"
)

func main() {
	if run() != nil {
		fmt.Fprintln(os.Stderr, "Queue check failed.")
		os.Exit(1)
	}
	fmt.Println("Verified committed notifications in memory and after restart.")
}
