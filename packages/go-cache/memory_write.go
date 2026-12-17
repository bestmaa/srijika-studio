package cache

import (
	"context"
)

func (m *memory) Write(ctx context.Context, e Entry) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	if !shareable(e.Values) {
		return errEntry
	}
	if _, exists := m.items[e.Key]; !exists && len(m.items) >= m.limit {
		for key := range m.items {
			delete(m.items, key)
			break
		}
	}
	m.items[e.Key] = copyEntry(e)
	return nil
}
