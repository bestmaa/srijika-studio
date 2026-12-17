package main

import (
	"context"
	"sync"

	"github.com/bestmaa/srijika-studio/packages/go-files"
)

type memory struct {
	mu      sync.RWMutex
	objects map[string][]byte
}

func replacement() files.Provider { return &memory{objects: make(map[string][]byte)} }

func check(ctx context.Context, key string) error {
	if ctx.Err() != nil {
		return files.ErrCancelled
	}
	return files.ValidateKey(key)
}
