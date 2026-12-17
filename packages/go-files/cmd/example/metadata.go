package main

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-files"
)

func (m *memory) Stat(ctx context.Context, key string) (files.Metadata, error) {
	data, err := m.lookup(ctx, key)
	if err != nil {
		return files.Metadata{}, err
	}
	return files.Metadata{Size: int64(len(data))}, nil
}

func (m *memory) Delete(ctx context.Context, key string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if err := check(ctx, key); err != nil {
		return err
	}
	delete(m.objects, key)
	return nil
}
