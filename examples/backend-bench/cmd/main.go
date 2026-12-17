package main

import (
	"bufio"
	"encoding/json"
	"os"
)

func run() bool {
	h, ok := open()
	if !ok {
		return false
	}
	defer h.client.Close()
	input, output := bufio.NewScanner(os.Stdin), json.NewEncoder(os.Stdout)
	if output.Encode(map[string]bool{"ready": true}) != nil {
		return false
	}
	for input.Scan() {
		var spec batch
		if json.Unmarshal(input.Bytes(), &spec) != nil || !spec.valid() {
			return false
		}
		reply, ok := measure(h, spec)
		if !ok || output.Encode(reply) != nil {
			return false
		}
	}
	return input.Err() == nil
}
