package cache

import (
	"context"
	"maps"
)

func (m *memory) Invalidate(ctx context.Context, tag [32]byte) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	maps.DeleteFunc(m.items, func(k Key, _ Entry) bool { return k.Record == tag })
	return nil
}

func (s *slots) Invalidate(ctx context.Context, tag [32]byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	for i, e := range s.cells {
		if e.Key.Record == tag {
			s.cells[i] = Entry{}
		}
	}
	return nil
}
