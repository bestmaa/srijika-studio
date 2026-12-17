package main

import (
	"bytes"
	"context"
	"io"

	"github.com/bestmaa/srijika-studio/packages/go-files"
)

func (m *memory) Put(ctx context.Context, key string, src io.Reader) (files.Metadata, error) {
	if err := check(ctx, key); err != nil {
		return files.Metadata{}, err
	}
	var pending bytes.Buffer
	meta, err := files.Transfer(ctx, &pending, src, 0)
	if err != nil {
		return files.Metadata{}, err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if ctx.Err() != nil {
		return files.Metadata{}, files.ErrCancelled
	}
	if _, ok := m.objects[key]; ok {
		return files.Metadata{}, files.ErrExists
	}
	m.objects[key] = pending.Bytes()
	return meta, nil
}
