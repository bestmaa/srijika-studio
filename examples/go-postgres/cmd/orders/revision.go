package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"maps"
	"slices"
)

func sorted(entries map[string]object) []object {
	rows := make([]object, 0, len(entries))
	for _, id := range slices.Sorted(maps.Keys(entries)) {
		rows = append(rows, entries[id])
	}
	return rows
}
func (g graph) render() object {
	view := object{"nodes": sorted(g.nodes), "edges": sorted(g.edges)}
	raw, _ := json.Marshal(view)
	sum := sha256.Sum256(raw)
	view["revision"] = hex.EncodeToString(sum[:])
	return view
}
