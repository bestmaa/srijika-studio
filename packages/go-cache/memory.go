package cache

import (
	"context"
	"sync"
)

type memory struct {
	mu    sync.Mutex
	limit int
	items map[Key]Entry
}

// NewMemory bounds entries with arbitrary eviction. Invalid capacity
// (outside 1..65536) disables this provider.
func NewMemory(capacity int) Provider {
	if !validCapacity(capacity) {
		return nil
	}
	return &memory{limit: capacity, items: make(map[Key]Entry)}
}

func (m *memory) Read(ctx context.Context, key Key) (Entry, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return Entry{}, false, err
	}
	e, ok := m.items[key]
	return copyEntry(e), ok, nil
}
