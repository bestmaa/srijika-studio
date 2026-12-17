package main

import (
	"fmt"
	"os"
	"strings"
	"time"
)

func main() {
	id, grams := requestData()
	switch grams {
	case -1:
		os.Exit(1)
	case -2:
		fmt.Print("not json\n")
	case -3:
		fmt.Print(strings.Repeat("x", 65537) + "\n")
	case -4:
		fmt.Print("{}\n{}\n")
	case -5:
		os.WriteFile("started", []byte(fmt.Sprint(os.Getpid())), 0600)
		time.Sleep(30 * time.Second)
	default:
		fmt.Printf(`{"version":1,"id":"%s","output":{"cents":%d}}`+"\n", id, 100+grams/10)
	}
}
