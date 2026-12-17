package cache

import (
	"encoding/binary"
	"sync"
)

type slots struct {
	mu    sync.RWMutex
	cells []Entry
}

// NewSlots uses a fixed direct-mapped table. A collision is a miss.
// Invalid capacity (outside 1..65536) disables this provider.
func NewSlots(capacity int) Provider {
	if !validCapacity(capacity) {
		return nil
	}
	return &slots{cells: make([]Entry, capacity)}
}

func (s *slots) index(k Key) int {
	hash := binary.BigEndian.Uint32(k.Record[:]) ^ binary.BigEndian.Uint32(k.Variant[:])
	return int(hash % uint32(len(s.cells)))
}
