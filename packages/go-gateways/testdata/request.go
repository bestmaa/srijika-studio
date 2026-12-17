package main

import (
	"encoding/json"
	"os"
)

func requestData() (string, int) {
	var request struct {
		ID    string
		Input map[string]int
	}
	if os.Getenv("SHIPPING_SECRET") != "" || len(os.Args) != 1 || json.NewDecoder(os.Stdin).Decode(&request) != nil {
		os.Exit(1)
	}
	return request.ID, request.Input["grams"]
}
