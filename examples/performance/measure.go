package main

import (
	"encoding/json"
	"os"
	"sort"
	"time"
)

func main() {
	samples := make([]map[string]any, 0, 21)
	phase := "cold"
	for i := 0; i < 21; i++ {
		start := time.Now()
		prices := make([]int, 0, 500)
		for id := 0; id < 500; id++ {
			if amount := (id*37 + i) % 1000; amount >= 250 {
				prices = append(prices, amount)
			}
		}
		sort.Ints(prices)
		ms := float64(time.Since(start)) / float64(time.Millisecond)
		if prices[0] < 250 {
			panic("Invalid prices")
		}
		samples = append(samples, map[string]any{"operation": "prices.filter", "phase": phase, "durationMs": ms})
		phase = "warm"
	}
	if err := json.NewEncoder(os.Stdout).Encode(map[string]any{"version": 1, "target": "go", "samples": samples}); err != nil {
		panic(err)
	}
}
