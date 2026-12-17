package main

import (
	"bytes"
	"context"
	"io"

	"github.com/bestmaa/srijika-studio/packages/go-files"
)

func (m *memory) lookup(ctx context.Context, key string) ([]byte, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	if err := check(ctx, key); err != nil {
		return nil, err
	}
	data, ok := m.objects[key]
	if !ok {
		return nil, files.ErrMissing
	}
	return data, nil
}

func (m *memory) Get(ctx context.Context, key string, dst io.Writer) (files.Metadata, error) {
	data, err := m.lookup(ctx, key)
	if err != nil {
		return files.Metadata{}, err
	}
	return files.Transfer(ctx, dst, bytes.NewReader(data), 0)
}
