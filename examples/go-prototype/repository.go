package main

import (
	"context"
	"sync"
)

type row map[string]any

// Rows are immutable once inserted.
type repository struct {
	mu   sync.RWMutex
	rows map[string]row
}

func (s *repository) insert(ctx context.Context, id string, data row) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if ctx.Err() != nil || s.rows[id] != nil {
		return false
	}
	s.rows[id] = data
	return true
}

func (s *repository) lookup(id string) row {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.rows[id]
}
