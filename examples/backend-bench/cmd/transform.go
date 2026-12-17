package main

import "encoding/json"

func transform(input []byte) int64 {
	var orders [][3]uint32
	if json.Unmarshal(input, &orders) != nil {
		return -1
	}
	for i, row := range orders {
		subtotal := row[1] * row[2]
		orders[i] = [3]uint32{row[0], subtotal, (subtotal*7 + 50) / 100}
	}
	body, err := json.Marshal(orders)
	if err != nil {
		return -1
	}
	var hash uint32
	for _, b := range body {
		hash = hash*31 + uint32(b)
	}
	return int64(hash)
}
