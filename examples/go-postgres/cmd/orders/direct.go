package main

import (
	"bufio"
	"encoding/json"
	"example.org/orders-http/adapter"
	"os"
)

func stdio(s adapter.Dispatcher) error {
	lines := bufio.NewScanner(os.Stdin)
	lines.Buffer(nil, 1<<20)
	output := json.NewEncoder(os.Stdout)
	for lines.Scan() {
		if err := output.Encode(process(s, lines.Bytes())); err != nil {
			return err
		}
	}
	return lines.Err()
}
