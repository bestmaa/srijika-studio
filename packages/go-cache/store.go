package cache

import (
	"errors"
	"maps"
)

var errEntry = errors.New("cache requires nonempty scalar fields")

func copyEntry(item Entry) Entry {
	item.Values = maps.Clone(item.Values)
	return item
}

func validCapacity(n int) bool {
	return n >= 1 && n <= 65536
}
