package main

import (
	"context"

	"github.com/bestmaa/srijika-studio/packages/go-storage"
)

type signedIn struct{ migrations }

func (s signedIn) Transaction(_ context.Context, fn func(storage.Transaction) error) error {
	return fn(s)
}
func (s signedIn) Exec(string, ...any) (int64, error) { return 1, nil }
