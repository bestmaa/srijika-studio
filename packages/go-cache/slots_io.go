package cache

import (
	"context"
)

func (s *slots) Write(ctx context.Context, e Entry) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	if !shareable(e.Values) {
		return errEntry
	}
	s.cells[s.index(e.Key)] = copyEntry(e)
	return nil
}

func (s *slots) Read(ctx context.Context, key Key) (Entry, bool, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if err := ctx.Err(); err != nil {
		return Entry{}, false, err
	}
	e := s.cells[s.index(key)]
	if e.Key != key || e.Values == nil {
		return Entry{}, false, nil
	}
	return copyEntry(e), true, nil
}
